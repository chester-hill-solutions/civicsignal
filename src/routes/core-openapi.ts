import { z } from 'zod';
import { ErrorEnvelopeSchema } from '../http';
import { retrievalObservationSchema } from '../corpora/retrieval-observation';
import { ENCODER_CONTRACT } from '../encoder';
import { CLAIM_BINDING_REASONS } from '../chat-claim-binding';
import { feedRecordSchema, feedResponseSchema } from '../web/policy-file-feed';
import { workspaceRelatedResponseSchema } from './workspace-related';

/** The one root contract for the core retrieval routes. */
export const CORE_OPENAPI_PATH = '/api/openapi.json';

const redistribution = z.enum(['open', 'cite-only', 'metadata-only']);

/**
 * One item after the licence gate. There is no runtime schema for this shape:
 * it is the CorpusItem type (vendor/@chester-hill-solutions/corpus/dist/policy.d.ts:88-114)
 * as actually produced by emitCorpusItem (dist/policy.js:38-75), which always
 * emits the identifying fields and drops body/excerpt the regime forbids.
 */
const corpusItemSchema = z.object({
  corpusId: z.string(),
  kind: z.enum(['statute', 'bill', 'debate', 'news', 'event', 'sentiment', 'document']),
  id: z.string(),
  title: z.string(),
  body: z.string().optional(),
  excerpt: z.string().optional(),
  citationUrl: z.string(),
  publishedAt: z.string().optional(),
  source: z.string(),
  language: z.string().optional(),
  jurisdiction: z.string().optional(),
  topics: z.array(z.string()).optional(),
  entities: z.array(z.object({ name: z.string(), type: z.string(), id: z.string().optional() })).optional(),
  sentiment: z.object({ score: z.number(), magnitude: z.number().optional() }).optional(),
  extra: z.record(z.string(), z.unknown()).optional(),
  redistribution,
  attribution: z.string(),
});

/** The caller's framing of the question (src/corpora/types.ts:86-91). */
const scopeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('topic') }),
  z.object({ type: z.literal('riding'), code: z.string(), name: z.string().optional() }),
  z.object({ type: z.literal('municipality'), name: z.string(), province: z.string().optional() }),
  z.object({ type: z.literal('jurisdiction'), code: z.string(), name: z.string().optional() }),
  z.object({ type: z.literal('region'), name: z.string() }),
]);

/**
 * The top-level retrieval observations the non-preview HTTP operations carry
 * (src/index.ts:133 appends the request's array after the route body). The array
 * is always present and may be empty; each entry is the runtime schema at
 * src/corpora/retrieval-observation.ts:19.
 */
const retrieval = z.array(retrievalObservationSchema);

/**
 * GET /api/statutes success. No runtime schema exists for the statutes body:
 * src/index.ts:130-132 builds it through runQuery (src/index.ts:368-382) as
 * { items, attribution }, where items are statuteItems
 * (src/corpora/adapters.ts:370-405) emitted by emitCorpusItem.
 */
export const coreStatutesResponseSchema = z.object({
  items: z.array(corpusItemSchema),
  attribution: z.string(),
  retrieval,
});

/**
 * GET /api/brief success. No runtime schema exists for this body: it is the
 * BriefResponse interface at src/routes/brief.ts:54-102, assembled by
 * buildBrief (src/routes/brief.ts:116-252).
 */
const sentimentPointSchema = z.object({ date: z.string(), score: z.number(), count: z.number().int().nonnegative() });
const spreadBucketSchema = z.object({ code: z.string(), label: z.string(), count: z.number().int().nonnegative(), share: z.number() });
export const coreBriefResponseSchema = z.object({
  topic: z.string(),
  generatedAt: z.string(),
  scope: scopeSchema,
  jurisdiction: z.string().nullable(),
  riding: z.string().nullable(),
  window: z.object({ since: z.string().nullable(), until: z.string().nullable() }),
  news: z.array(corpusItemSchema),
  debate: z.array(corpusItemSchema),
  legislation: z.array(corpusItemSchema),
  bills: z.array(corpusItemSchema),
  citation: z.object({
    act: z.string(), section: z.string(), resolved: z.boolean(), item: corpusItemSchema.nullable(),
    status: z.string().optional(), inForce: z.boolean().optional(),
  }).nullable(),
  sentiment: z.object({ series: z.array(sentimentPointSchema), mean: z.number().nullable(),
    volume: z.number().int().nonnegative(), note: z.string() }),
  spread: z.object({ byJurisdiction: z.array(spreadBucketSchema), byRiding: z.array(spreadBucketSchema),
    coverage: z.object({ attributed: z.number().int().nonnegative(), total: z.number().int().nonnegative() }),
    note: z.string() }),
  coverage: z.array(z.object({ corpusId: z.string(), title: z.string(), count: z.number().int().nonnegative(),
    redistribution, licence: z.string(),
    status: z.enum(['supported', 'no-results', 'unavailable', 'excluded']), reason: z.string() })),
  attribution: z.array(z.string()),
  retrieval,
});

/**
 * GET /api/changes success. No runtime schema exists for this body: it is the
 * ChangesResponse interface at src/routes/changes.ts:38-50, built by
 * readStatuteChanges (src/routes/changes.ts:169-223).
 */
const statuteChangeSchema = z.object({
  id: z.number().int().nonnegative(),
  corpusId: z.string(),
  change: z.enum(['added', 'changed', 'removed']),
  rowId: z.string(),
  instrument: z.string(),
  citation: z.string(),
  section: z.string(),
  heading: z.string().nullable(),
  status: z.string().nullable(),
  sourceUrl: z.string().nullable(),
  occurredAt: z.string(),
  recordedAt: z.string(),
});
export const coreChangesResponseSchema = z.object({
  corpusId: z.string(),
  items: z.array(statuteChangeSchema),
  count: z.number().int().nonnegative(),
  after: z.number().int().nonnegative(),
  nextAfter: z.number().int().nonnegative(),
  hasMore: z.boolean(),
  window: z.object({ since: z.string().nullable(), until: z.string().nullable() }),
  scope: z.object({ sourceId: z.string(), language: z.enum(['en', 'fr']) }).optional(),
  recordedWindow: z.object({ since: z.string(), until: z.string() }).optional(),
  coverage: z.object({ status: z.literal('observed-only'), revision: z.string(),
    asOf: z.string(), lastRunAt: z.string() }).optional(),
  provenance: z.object({ source: z.string(), licence: z.string(), licenceUrl: z.string(),
    attribution: z.string(), note: z.string() }),
  retrieval,
});

/**
 * POST /api/chat success. No runtime schema exists for this body: it is the
 * ChatResult interface at src/routes/chat.ts:304-321, returned by runChat
 * (src/routes/chat.ts:374-442). CitedItem is src/byok.ts:209-218.
 */
export const coreChatResponseSchema = z.object({
  answer: z.string(),
  provider: z.enum(['anthropic', 'openai', 'google', 'opencode-zen']),
  model: z.string(),
  cited: z.array(z.object({ corpusId: z.string(), title: z.string(), text: z.string(),
    citationUrl: z.string(), source: z.string(), publishedAt: z.string().optional(), redistribution })),
  scope: scopeSchema,
  generation: z.object({ status: z.literal('skipped'), reason: z.literal('no-retrieved-material') }).optional(),
  refusal: z.object({ code: z.literal('CLAIM_BINDING_FAILED'),
    reason: z.enum(CLAIM_BINDING_REASONS), message: z.string() }).optional(),
  retrieval,
});

/**
 * POST /api/match success. No runtime schema exists for this body: src/index.ts:114-121
 * returns { matches, count, corpus } where matches are the VectorMatch rows at
 * src/vector-index.ts:18-23.
 */
export const coreMatchResponseSchema = z.object({
  matches: z.array(z.object({ id: z.string(), score: z.number(),
    metadata: z.record(z.string(), z.union([z.string(), z.number()])) })),
  count: z.number().int().nonnegative(),
  corpus: z.string(),
  retrieval,
});

/**
 * GET /api/workspace/feed success. feedResponseSchema is the runtime schema in
 * src/web/policy-file-feed.ts; prepareWorkspaceFeed returns that shape (with
 * additive per-language coverage cells on each coverage item).
 *
 * The preview branch returns jsonResponse(body) directly (src/index.ts), so the
 * workspace previews carry no top-level retrieval array, unlike the five
 * operations below.
 */
export const coreWorkspaceFeedResponseSchema = feedResponseSchema;

/**
 * GET /api/workspace/record success: { record } (src/routes/workspace-feed.ts:750-769),
 * with record validated by the runtime feedRecordSchema (src/web/policy-file-feed.ts:63-86).
 */
export const coreWorkspaceRecordResponseSchema = z.object({ record: feedRecordSchema.nullable() });

/** GET /api/workspace/related success: the exported runtime schema, unchanged. */
export const coreWorkspaceRelatedResponseSchema = workspaceRelatedResponseSchema;

function jsonSchema(schema: z.ZodType, input = false) {
  const { $schema, ...document } = z.toJSONSchema(schema, { io: input ? 'input' : 'output' });
  return document;
}

function response(description: string, schema: z.ZodType,
  examples?: Record<string, { summary: string; value: unknown }>) {
  return { description, content: { 'application/json': { schema: jsonSchema(schema),
    ...(examples ? { examples } : {}) } } };
}

type ErrorCodes = readonly string[];

function errors(codesByStatus: Record<number, ErrorCodes>) {
  return Object.fromEntries(Object.entries(codesByStatus).map(([status, codes]) => [status,
    response(`The request failed with HTTP ${status}.`, ErrorEnvelopeSchema.extend({ code: z.enum(codes) }))]));
}

/** Merge per-route codes into the shared error map. */
function withErrors(base: Record<number, string[]>, extra: Record<number, ErrorCodes>): Record<number, ErrorCodes> {
  const merged: Record<number, ErrorCodes> = { ...base };
  for (const [status, codes] of Object.entries(extra)) {
    const key = Number(status);
    merged[key] = [...new Set([...(merged[key] ?? []), ...codes])];
  }
  return merged;
}

/**
 * Access and billing failures every authenticated, billable route can emit:
 * authenticateRequest (src/access.ts:34-73), requireMethod (src/index.ts:160-162)
 * and the billing denial (vendor/@chester-hill-solutions/api-billing/dist/meter.js:19,43).
 */
const sharedErrors: Record<number, string[]> = {
  400: ['INVALID_ARGUMENT'],
  401: ['KEY_REQUIRED', 'KEY_INVALID'],
  403: ['CAPABILITY_REQUIRED', 'WRONG_KEY_KIND', 'WORKSPACE_DISABLED'],
  405: ['METHOD_NOT_ALLOWED'],
  429: ['FUSE_EXCEEDED'],
  502: ['UPSTREAM_UNAVAILABLE'],
  503: ['AUTH_UNAVAILABLE', 'USAGE_UNAVAILABLE'],
};

const workspaceParam = { name: 'workspace', in: 'query', required: false,
  schema: { type: 'string', minLength: 1, maxLength: 160 },
  description: 'Only for an exact act and section lookup: require the key to belong to this workspace. A mismatch is HTTP 403 WORKSPACE_MISMATCH before usage is consumed (src/index.ts:168-178).',
  example: 'customer_kept' };

const changesWorkspaceParam = { name: 'workspace', in: 'query', required: false,
  schema: { type: 'string', minLength: 1, maxLength: 160 },
  description: 'Exact-scope lookup: the key workspace. Supply it with sourceId, language, recordedSince and recordedUntil. A mismatch is HTTP 403 WORKSPACE_MISMATCH before usage is consumed (src/index.ts:168-178).',
  example: 'customer_kept' };

/**
 * The parameters parseQuery accepts (src/routes/query.ts:22-59). The parser is
 * hand-written, so this list mirrors its known set and bounds rather than being
 * generated from it.
 */
const retrievalParameters = [
  { name: 'topic', in: 'query', required: false, schema: { type: 'string', minLength: 1, maxLength: 4000 },
    description: 'Free-text topic. Topic search needs the semantic encoder and index.', example: 'clean electricity' },
  { name: 'keyword', in: 'query', required: false, style: 'form', explode: true,
    schema: { type: 'array', maxItems: 8, items: { type: 'string', minLength: 1, maxLength: 80 } },
    description: 'Repeat up to 8 times. With a topic, every keyword must appear in the provision.', example: ['electricity'] },
  { name: 'jurisdiction', in: 'query', required: false, schema: { type: 'string' },
    description: 'Only CA is served; any other value is HTTP 501 UNSUPPORTED_COVERAGE.', example: 'CA' },
  { name: 'riding', in: 'query', required: false, schema: { type: 'string' },
    description: 'Not served in v1: any riding is HTTP 501 UNSUPPORTED_COVERAGE.', example: '35047' },
  { name: 'since', in: 'query', required: false, schema: { type: 'string' },
    description: 'Not served by statute retrieval: HTTP 501 UNSUPPORTED_COVERAGE. Use /api/changes.', example: '2026-01-01' },
  { name: 'until', in: 'query', required: false, schema: { type: 'string' },
    description: 'Not served by statute retrieval: HTTP 501 UNSUPPORTED_COVERAGE. Use /api/changes.', example: '2026-12-31' },
  { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 50 },
    description: '1 to 50. When omitted the corpus resolves its own default (25).', example: 10 },
  { name: 'scope', in: 'query', required: false, schema: { type: 'string' },
    description: 'topic, riding:<code>, jurisdiction:<code>, municipality:<name>[,<province>] or region:<name>. Only topic and jurisdiction:CA are served.', example: 'topic' },
  { name: 'language', in: 'query', required: false, schema: { type: 'string', maxLength: 20, pattern: '^(?:en|fr)(?:-[a-z]{2})?$' },
    description: 'en or fr, optionally with a regional suffix; matched case-insensitively. Omitted: inferred from the act, topic or keywords.', example: 'en' },
  { name: 'act', in: 'query', required: false, schema: { type: 'string', minLength: 1, maxLength: 200 },
    description: 'Exact instrument title. Supply together with section.', example: 'Test Act' },
  { name: 'section', in: 'query', required: false, schema: { type: 'string', minLength: 1, maxLength: 60 },
    description: 'Exact provision label. Supply together with act.', example: '1' },
];

/**
 * The change-feed parameters validateChangesRequest and parseChangesQuery accept
 * (src/routes/changes.ts:92-108 and :110-129). corpus is limited to
 * statutes-canada; the exact-scope group requires all five fields plus workspace.
 */
const changesParameters = [
  { name: 'after', in: 'query', required: false, schema: { type: 'integer', minimum: 0, default: 0 },
    description: 'Keyset cursor: return rows with id greater than this. Echo nextAfter back.', example: 0 },
  { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
    description: '1 to 100.', example: 20 },
  { name: 'since', in: 'query', required: false, schema: { type: 'string' },
    description: 'YYYY-MM-DD or UTC ISO timestamp, inclusive.', example: '2026-10-01' },
  { name: 'until', in: 'query', required: false, schema: { type: 'string' },
    description: 'YYYY-MM-DD or UTC ISO timestamp, inclusive.', example: '2026-10-31' },
  { name: 'change', in: 'query', required: false, schema: { type: 'string', enum: ['added', 'changed', 'removed'] },
    description: 'Only this event kind.' },
  { name: 'corpus', in: 'query', required: false, schema: { type: 'string' },
    description: 'The v1 change feed covers only statutes-canada; any other value is HTTP 501 UNSUPPORTED_COVERAGE.' },
  changesWorkspaceParam,
  { name: 'sourceId', in: 'query', required: false, schema: { type: 'string' },
    description: 'Exact-scope lookup: a LIMS-anchored federal statute source ID. Requires language, recordedSince, recordedUntil and workspace, and excludes since/until/change.' },
  { name: 'language', in: 'query', required: false, schema: { type: 'string', enum: ['en', 'fr'] },
    description: 'Exact-scope lookup: the source ID language.' },
  { name: 'recordedSince', in: 'query', required: false, schema: { type: 'string' },
    description: 'Exact-scope lookup: UTC timestamp, at most 30 days before recordedUntil.' },
  { name: 'recordedUntil', in: 'query', required: false, schema: { type: 'string' },
    description: 'Exact-scope lookup: UTC timestamp.' },
];

/**
 * The workspace feed parameters, from QuerySchema (src/routes/workspace-feed.ts:20-52).
 * An omitted limit defaults to 10, language to en and session to 45-1.
 */
const workspaceFeedParameters = [
  { name: 'question', in: 'query', required: false, schema: { type: 'string', maxLength: 2000, default: '' },
    description: 'Free-text question. When no term is supplied, up to four words of it are searched.' },
  { name: 'termEn', in: 'query', required: false, schema: { type: 'string', maxLength: 300, default: '' },
    description: 'English watch term.' },
  { name: 'termFr', in: 'query', required: false, schema: { type: 'string', maxLength: 300, default: '' },
    description: 'French watch term.' },
  { name: 'exclusionsEn', in: 'query', required: false, schema: { type: 'string', maxLength: 1500, default: '' },
    description: 'Newline-separated English phrases to hide.' },
  { name: 'exclusionsFr', in: 'query', required: false, schema: { type: 'string', maxLength: 1500, default: '' },
    description: 'Newline-separated French phrases to hide.' },
  { name: 'language', in: 'query', required: false, schema: { type: 'string', enum: ['en', 'fr'], default: 'en' } },
  { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 20, default: 10 } },
  { name: 'session', in: 'query', required: false, schema: { type: 'string', pattern: '^\\d{1,2}-\\d{1,2}$', default: '45-1' } },
  { name: 'gazetteSince', in: 'query', required: false, schema: { type: 'string', format: 'date' },
    description: 'Supply both gazetteSince and gazetteUntil, or neither; the checked range is at most 92 days.' },
  { name: 'gazetteUntil', in: 'query', required: false, schema: { type: 'string', format: 'date' },
    description: 'Supply both gazetteSince and gazetteUntil, or neither.' },
];

/** The workspace record parameters, from RecordQuerySchema (src/routes/workspace-feed.ts:719-722). */
const workspaceRecordParameters = [
  { name: 'recordKey', in: 'query', required: true, schema: { type: 'string', minLength: 1, maxLength: 300 },
    description: 'A key the feed returned, e.g. committee:<id>:<en|fr>.', example: 'committee:house-envi-study-1:en' },
  { name: 'session', in: 'query', required: false, schema: { type: 'string', pattern: '^\\d{1,2}-\\d{1,2}$', default: '45-1' } },
];

/** The semantic-related parameters, from QuerySchema (src/routes/workspace-related.ts:13-19). */
const workspaceRelatedParameters = [
  { name: 'question', in: 'query', required: false, schema: { type: 'string', maxLength: 2000, default: '' } },
  { name: 'termEn', in: 'query', required: false, schema: { type: 'string', maxLength: 300, default: '' } },
  { name: 'termFr', in: 'query', required: false, schema: { type: 'string', maxLength: 300, default: '' } },
  { name: 'language', in: 'query', required: false, schema: { type: 'string', enum: ['en', 'fr'], default: 'en' } },
  { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 20, default: 10 } },
];

const chatBodySchema = z.object({
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']),
    content: z.string().min(1).max(8000) })).min(1).max(32),
  topic: z.string().min(1).max(4000).optional(),
  jurisdiction: z.string().min(1).max(128).optional(),
  riding: z.string().min(1).max(128).optional(),
  provider: z.enum(['anthropic', 'openai', 'google', 'opencode-zen']).optional(),
  model: z.string().min(1).max(200).regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/).optional(),
  maxTokens: z.number().int().min(1).max(4096).optional(),
});

const matchBodySchema = z.object({
  vector: z.array(z.number()).length(ENCODER_CONTRACT.dimensions),
  corpus: z.enum(['statutes-canada']).optional().describe('Omitted: statutes-canada.'),
  topK: z.number().int().min(1).max(50).optional().describe('Neighbours to return. Omitted: 10.'),
  language: z.enum(['en', 'fr']).optional().describe('Restrict matches to one language edition. Omitted: no language filter.'),
});

function requestBody(schema: z.ZodType, description: string,
  examples?: Record<string, { summary: string; value: unknown }>) {
  return { required: true, description, content: { 'application/json': { schema: jsonSchema(schema, true),
    ...(examples ? { examples } : {}) } } };
}

export function coreOpenApi(origin: string) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'CivicSignal core retrieval API',
      version: '0.1.0',
      description: 'The root HTTP contract for federal statute retrieval, briefs, the observed change feed, chat, vector match and the workspace previews. '
        + 'Every non-preview authenticated success carries a top-level retrieval array of bounded observations. '
        + 'One unit is consumed per successful billable retrieval.',
      contact: { name: 'CivicSignal', url: origin },
      license: { name: 'Open Government Licence - Canada', url: 'https://open.canada.ca/en/open-government-licence-canada' },
    },
    servers: [{ url: origin }],
    security: [{ workspaceKey: [] }],
    tags: [
      { name: 'Statutes', description: 'Federal statute and regulation retrieval.' },
      { name: 'Briefs', description: 'Cited multi-corpus briefs.' },
      { name: 'Changes', description: 'Observed statute corpus changes.' },
      { name: 'Chat', description: 'BYOK generation over retrieved material.' },
      { name: 'Match', description: 'Bring-your-own-vector matching.' },
      { name: 'Workspace', description: 'Workspace feed, record and semantic-related previews.' },
    ],
    components: { securitySchemes: { workspaceKey: { type: 'http', scheme: 'bearer',
      description: 'Workspace API key with the civicsignal.retrieve capability.' } } },
    paths: {
      '/api/statutes': { get: {
        operationId: 'searchStatutes', tags: ['Statutes'],
        summary: 'Look up a federal provision or search statutes by topic',
        description: 'act and section together take the exact-citation path and always win. Otherwise a topic or keyword is required and topic search needs semantic retrieval. The v1 corpus is the current Canadian federal revision: since/until and non-federal geography are rejected before retrieval.',
        parameters: [...retrievalParameters, workspaceParam],
        responses: {
          200: response('Emitted corpus items and the attribution block.', coreStatutesResponseSchema, {
            exact: { summary: 'Exact act and section', value: { items: [{ corpusId: 'statutes-canada', kind: 'statute',
              id: 'acts-en-one', title: 'Test Act s. 1', body: 'A verified test provision.',
              citationUrl: 'https://example.test/act/1', source: 'Government of Canada (Justice Laws Website)', jurisdiction: 'CA', language: 'en',
              extra: { act: 'Test Act', section: '1', status: 'in-force', inForce: true },
              redistribution: 'open', attribution: 'Source: Justice Laws Website, Government of Canada. Reproduced under the Open Government Licence - Canada.' }],
            attribution: 'Source: Justice Laws Website, Government of Canada. Reproduced under the Open Government Licence - Canada.', retrieval: [] } },
          }),
          ...errors(withErrors(sharedErrors, {
            403: ['WORKSPACE_MISMATCH'], 501: ['UNSUPPORTED_COVERAGE'], 503: ['RETRIEVAL_UNAVAILABLE'],
          })),
        },
      } },
      '/api/brief': { get: {
        operationId: 'getBrief', tags: ['Briefs'],
        summary: 'Build a cited brief from federal statutes and regulations',
        description: 'Supply a topic, keywords or an exact act and section; the brief places a resolved citation first in legislation. Coverage reports each corpus as supported, no-results, unavailable or excluded rather than silently omitting it. Topic and keyword retrieval need semantic retrieval.',
        parameters: retrievalParameters,
        responses: {
          200: response('The brief, its coverage and attribution.', coreBriefResponseSchema),
          ...errors(withErrors(sharedErrors, { 501: ['UNSUPPORTED_COVERAGE'], 503: ['RETRIEVAL_UNAVAILABLE'] })),
        },
      } },
      '/api/changes': { get: {
        operationId: 'listStatuteChanges', tags: ['Changes'],
        summary: 'Page observed statute corpus changes',
        description: 'A keyset feed of observed ingestion events: occurredAt is the source revision date and recordedAt is ingestion time. Events do not establish a legal effective date and no full provision text is returned. The exact-scope group checks one LIMS-anchored edition in a recorded window instead.',
        parameters: changesParameters,
        responses: {
          200: response('The change page, its window and provenance.', coreChangesResponseSchema),
          ...errors(withErrors(sharedErrors, {
            403: ['WORKSPACE_MISMATCH'], 501: ['UNSUPPORTED_COVERAGE'], 503: ['RETRIEVAL_UNAVAILABLE'],
          })),
        },
      } },
      '/api/chat': { post: {
        operationId: 'chatOverCorpus', tags: ['Chat'],
        summary: 'Ask a question over retrieved statute material with your own generation key',
        description: 'Requires x-civicsignal-byok-provider and x-civicsignal-byok-key headers. The last message must be from the user and the conversation is bounded to 32 messages, 8000 characters each and 32000 in total. The answer must cite a retrieved link; a refusal is returned when claim binding is enforced and fails.',
        requestBody: requestBody(chatBodySchema, 'The conversation and optional retrieval framing.',
          { example: { summary: 'One question', value: { messages: [{ role: 'user', content: 'What does the Test Act say about section 1?' }], topic: 'Test Act section 1', maxTokens: 512 } } }),
        responses: {
          200: response('The answer, cited items and scope, or a bounded refusal.', coreChatResponseSchema),
          ...errors(withErrors(sharedErrors, { 413: ['INVALID_ARGUMENT'], 501: ['UNSUPPORTED_COVERAGE'], 503: ['RETRIEVAL_UNAVAILABLE'] })),
        },
      } },
      '/api/match': { post: {
        operationId: 'matchVectors', tags: ['Match'],
        summary: 'Find nearest statute vectors for a client-made embedding',
        description: 'Send exactly 768 finite coordinates with non-zero magnitude from the published encoder contract. Matches do not assert answerability. Only statutes-canada is supported, and vector retrieval must be configured. An optional language narrows the index filter to one official edition, exactly as /api/statutes does; omitted, both editions compete as before.',
        requestBody: requestBody(matchBodySchema, 'The query vector and optional bounds.',
          { example: { summary: 'One vector from the published encoder', value: { vector: Array.from({ length: ENCODER_CONTRACT.dimensions }, () => 0.1), topK: 10, corpus: 'statutes-canada' } } }),
        responses: {
          200: response('Nearest matches and their metadata.', coreMatchResponseSchema),
          ...errors(withErrors(sharedErrors, { 413: ['INVALID_ARGUMENT'], 503: ['RETRIEVAL_UNAVAILABLE'] })),
        },
      } },
      '/api/workspace/feed': { get: {
        operationId: 'getWorkspaceFeed', tags: ['Workspace'],
        summary: 'Read one normalized workspace feed',
        description: 'Deterministic matches across connected sources with coverage, hidden-exclusion counts and reader content state. Each coverage item carries optional additive per-language (en/fr) cells using closed states and reason codes; missing cells normalize to unknown and never imply coverage. Preview sources are switched on per deployment; unconnected sources are reported as not covered, never as empty results.',
        parameters: workspaceFeedParameters,
        responses: { 200: response('Feed records and coverage.', coreWorkspaceFeedResponseSchema), ...errors(sharedErrors) },
      } },
      '/api/workspace/record': { get: {
        operationId: 'getWorkspaceRecord', tags: ['Workspace'],
        summary: 'Resolve one workspace record by key',
        description: 'Resolves a committee study, report or government response the feed returned, for structural links and the reader. Unknown or non-structural keys return record: null.',
        parameters: workspaceRecordParameters,
        responses: { 200: response('The record, or null.', coreWorkspaceRecordResponseSchema), ...errors(sharedErrors) },
      } },
      '/api/workspace/related': { get: {
        operationId: 'getWorkspaceRelated', tags: ['Workspace'],
        summary: 'Find semantically related workspace material',
        description: 'An explicitly untrusted preview over the 768-dimension EmbeddingGemma 2 chunk index, separate from the deterministic feed. Term matches from the committee and Hansard full-text indexes are labelled as such.',
        parameters: workspaceRelatedParameters,
        responses: { 200: response('Related results, coverage and index identity.', coreWorkspaceRelatedResponseSchema), ...errors(sharedErrors) },
      } },
    },
  };
}