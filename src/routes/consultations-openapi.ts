import { z } from 'zod';
import {
  ConsultationCoverageSchema, ConsultationLookupResponseSchema, ConsultationSearchResponseSchema,
} from '../corpora/consultations';
import { CONSULTATIONS_API_PATH, CONSULTATIONS_OPENAPI_PATH, ConsultationCoverageQuery,
  ConsultationLookupQuery, ConsultationSearchQuery } from './consultations';
import { ErrorEnvelopeSchema } from '../http';
import { SOURCE_FEED_ERROR_CODES } from './source-feed-contract';

function response(description: string, schema: z.ZodType) {
  const { $schema, ...document } = z.toJSONSchema(schema);
  return { description, content: { 'application/json': { schema: document } } };
}

function queryParameters(shape: Record<string, z.ZodType>) {
  return Object.entries(shape).map(([name, schema]) => ({
    name, in: 'query', required: !schema.safeParse(undefined).success,
    schema: z.toJSONSchema(schema, { io: 'input' }),
  }));
}

const errors = Object.fromEntries(Object.entries(SOURCE_FEED_ERROR_CODES).map(([status, codes]) => [status,
  response(`The request failed with HTTP ${status}.`, ErrorEnvelopeSchema.extend({ code: z.enum(codes) }))]));
const idParameter = { in: 'path', name: 'id', required: true,
  schema: { type: 'string', pattern: '^[a-z0-9.-]+_[a-z0-9.-]+$' } };

export function consultationsOpenApi() {
  const paths = {
    [CONSULTATIONS_OPENAPI_PATH]: { get: { operationId: 'getConsultationsOpenApi',
      summary: 'Discover the federal consultations API', security: [],
      responses: { 200: { description: 'OpenAPI 3.1 contract document.',
        content: { 'application/json': { schema: { type: 'object' } } } } } } },
    [CONSULTATIONS_API_PATH]: { get: { operationId: 'searchConsultations',
      summary: 'Search Government of Canada consultation catalogue metadata',
      description: 'D-08 metadata-only pre-alpha scope under the Open Government Licence - Canada: searches selected-language catalogue metadata only (title, identifier, institution, status wording/code and publisher subject/partner labels). Description text is never searched and no description excerpts or snippets are emitted. Results are ranked with title matches first; state is computed from inclusive UTC start and end dates at asOf. Each response carries OGL attribution, licence and dataset links, the observed date, and an official HTTPS source link (or the portal dataset link with a visible gap flag).',
      parameters: queryParameters(ConsultationSearchQuery.shape),
      responses: { 200: response('Matching consultation metadata.', ConsultationSearchResponseSchema), ...errors } } },
    [`${CONSULTATIONS_API_PATH}/coverage`]: { get: { operationId: 'getConsultationCoverage',
      summary: 'Inspect consultation catalogue coverage',
      description: 'Returns metadata-only OGL rights, observation and source hashes, counts by state/status code, metadata completeness and link-kind gaps, report availability counts and revision totals. No description, report or notice content is emitted.',
      parameters: queryParameters(ConsultationCoverageQuery.shape),
      responses: { 200: response('Catalogue coverage and completeness counts.', ConsultationCoverageSchema), ...errors } } },
    [`${CONSULTATIONS_API_PATH}/{id}`]: { get: { operationId: 'getConsultation',
      summary: 'Look up a consultation metadata record and its revisions',
      description: 'D-08 metadata-only scope: returns catalogue metadata, per-language titles and official HTTPS source links (or the portal dataset link with a visible gap flag), observed timestamps and metadata-only revision field names. Descriptions, rationale, audience, report links/outcomes, participation notices, submissions and linked notice text are never emitted or read.',
      parameters: [idParameter, ...queryParameters(ConsultationLookupQuery.shape)],
      responses: { 200: response('Current consultation metadata record and newest-first metadata revision history.', ConsultationLookupResponseSchema), ...errors } } },
  };
  return { openapi: '3.1.0', info: { title: 'CivicSignal Government of Canada consultations', version: '0.1.0' },
    components: { securitySchemes: { workspaceKey: { type: 'http', scheme: 'bearer',
      description: 'Workspace key with civicsignal.retrieve.' } } },
    security: [{ workspaceKey: [] }], paths };
}
