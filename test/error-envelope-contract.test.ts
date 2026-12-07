import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RetrievalObservation } from '../src/corpora/retrieval-observation';
import { ErrorEnvelopeSchema, errorResponse } from '../src/http';
import type { Env } from '../src/types';
import { BILL_BRIEF_PATH } from '../src/routes/bill-trace';
import { billTraceOpenApi } from '../src/routes/bill-trace-openapi';
import { COMMITTEE_CORPUS_PATH } from '../src/routes/committee-corpus';
import { committeeStudyOpenApi } from '../src/routes/committee-study-openapi';
import { CONSULTATIONS_API_PATH } from '../src/routes/consultations';
import { consultationsOpenApi } from '../src/routes/consultations-openapi';
import { FUNDING_API_PATH } from '../src/routes/funding';
import { fundingOpenApi } from '../src/routes/funding-openapi';
import { GAZETTE_PATHS } from '../src/routes/gazette-contract';
import { gazetteOpenApi } from '../src/routes/gazette-openapi';
import { HANSARD_PATHS } from '../src/routes/hansard-contract';
import { hansardOpenApi } from '../src/routes/hansard-openapi';
import { parliamentCatalogueOpenApi } from '../src/routes/parliament-catalogue-openapi';
import { sourceFeedOperation } from '../src/routes/source-feed-openapi';
import { WRITTEN_QUESTIONS_PATHS } from '../src/routes/written-questions-contract';
import { writtenQuestionOpenApi } from '../src/routes/written-questions-openapi';
import { buildGedsOpenApi } from '../src/geds/openapi';
import * as gazetteContract from '../src/routes/gazette-contract';
import * as hansardContract from '../src/routes/hansard-contract';
import * as sourceFeedContract from '../src/routes/source-feed-contract';
import * as writtenQuestionsContract from '../src/routes/written-questions-contract';

const env = {} as Env;

const observation: RetrievalObservation = {
  version: 1, corpusId: 'statutes-canada', backend: 'vectorize', revision: 'revision-1', parserVersion: null,
  policy: 'exact-citation', encoderModel: 'fixture-encoder', mode: 'exact', decision: 'unavailable',
  languageFilter: null, preRefusalTopScore: null, scoreSource: 'none', scoredAt: null,
  vectorFloor: null, candidateCount: 0, resultCount: 0, cache: 'disabled', fallback: false,
  providers: { encoder: 'not-called', vector: 'not-called', reranker: 'not-called', rows: 'not-called' },
  elapsedMs: 1,
};

async function envelopeOf(response: Response) {
  return ErrorEnvelopeSchema.parse(await response.json());
}

type JsonSchema = { required?: string[]; properties?: Record<string, unknown> };
const envelope = z.toJSONSchema(ErrorEnvelopeSchema) as unknown as JsonSchema;

function dig(value: unknown, ...keys: string[]): unknown {
  return keys.reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], value);
}

const errorComponents: Array<[string, () => unknown]> = [
  ['bill trace', () => dig(billTraceOpenApi(), 'paths', BILL_BRIEF_PATH, 'get', 'responses', '400', 'content', 'application/json', 'schema')],
  ['committee study', () => dig(committeeStudyOpenApi(), 'paths', `${COMMITTEE_CORPUS_PATH}/search`, 'get', 'responses', '400', 'content', 'application/json', 'schema')],
  ['consultations', () => dig(consultationsOpenApi(), 'paths', CONSULTATIONS_API_PATH, 'get', 'responses', '400', 'content', 'application/json', 'schema')],
  ['funding', () => dig(fundingOpenApi(), 'paths', FUNDING_API_PATH, 'get', 'responses', '400', 'content', 'application/json', 'schema')],
  ['gazette', () => dig(gazetteOpenApi(), 'paths', GAZETTE_PATHS.search, 'get', 'responses', '400', 'content', 'application/json', 'schema')],
  ['hansard', () => dig(hansardOpenApi(), 'paths', HANSARD_PATHS.house, 'get', 'responses', '400', 'content', 'application/json', 'schema')],
  ['parliament catalogue', () => dig(parliamentCatalogueOpenApi(), 'paths', '/api/parliament/bills', 'get', 'responses', '400', 'content', 'application/json', 'schema')],
  ['source feed', () => dig(sourceFeedOperation('gazette'), 'get', 'responses', '400', 'content', 'application/json', 'schema')],
  ['written questions', () => dig(writtenQuestionOpenApi(), 'paths', WRITTEN_QUESTIONS_PATHS.search, 'get', 'responses', '400', 'content', 'application/json', 'schema')],
  ['geds', () => dig(buildGedsOpenApi(), 'components', 'schemas', 'Error')],
];

describe('OpenAPI error components extend the shared envelope', () => {
  it.each(errorComponents)('%s', (_name, component) => {
    const document = component() as JsonSchema;
    expect(document.required).toEqual(envelope.required);
    expect(Object.keys(document.properties ?? {})).toEqual(Object.keys(envelope.properties ?? {}));
  });
});

describe('the shared envelope describes what errorResponse emits', () => {
  it('accepts a plain route error with a timestamp', async () => {
    const body = await envelopeOf(errorResponse('NOT_FOUND', 'No route for /missing', env, null, 'req_plain', 404));
    expect(body).toMatchObject({ error: 'No route for /missing', code: 'NOT_FOUND', correlationId: 'req_plain' });
    expect(body.timestamp).toBeTypeOf('number');
  });

  it('accepts retrieval observations in full', async () => {
    const body = await envelopeOf(errorResponse('UPSTREAM_UNAVAILABLE', 'Retry later.', env, null, 'req_retrieval', 502, [observation]));
    expect(body.retrieval).toEqual([observation]);
  });

  it('accepts a BYOK generation failure', async () => {
    const generation = {
      provider: 'anthropic' as const, phase: 'response-validation' as const,
      upstreamStatus: 200, validationCode: 'citation-invalid' as const,
    };
    const body = await envelopeOf(errorResponse('UPSTREAM_UNAVAILABLE', 'Retry later.', env, null, 'req_generation', 502, [], generation));
    expect(body.generation).toEqual({
      provider: 'anthropic', phase: 'response-validation', upstreamStatus: 200, validationCode: 'citation-invalid',
    });
  });

  it('accepts a billing denial without a timestamp', () => {
    const parsed = ErrorEnvelopeSchema.safeParse({
      code: 'FUSE_EXCEEDED', error: 'Monthly usage fuse exceeded', correlationId: 'req_billing',
      count: 3, limit: 100, month: '2026-12',
    });
    expect(parsed.success).toBe(true);
  });
});

describe('the contract modules no longer own error schemas', () => {
  it.each([
    ['gazette', gazetteContract, 'GazetteErrorSchema'],
    ['hansard', hansardContract, 'HansardErrorSchema'],
    ['source feed', sourceFeedContract, 'SourceFeedErrorSchema'],
    ['written questions', writtenQuestionsContract, 'WrittenQuestionErrorSchema'],
  ] as const)('%s', (_name, contract, schema) => {
    expect(contract).not.toHaveProperty(schema);
  });
});
