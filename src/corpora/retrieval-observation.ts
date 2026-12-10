import { z } from 'zod';
import { ENCODER_CONTRACT } from '../encoder';
import { MAX_JEV_FAILURE_COUNT } from '../jev';
import { publishedParserVersion } from './parser-version';
import type { CorpusContext, CorpusQuery } from './types';

const providerStatus = z.enum(['not-called', 'ok', 'error', 'disabled']);
/** The bounded failure phases of one provider exchange, shared by every record. */
const providerPhase = z.enum(['request-serialization', 'transport', 'upstream-http', 'response-body',
  'response-parse', 'timeout', 'cancelled', 'response-validation']);
export const rerankerFailureSchema = z.object({
  phase: providerPhase,
  upstreamStatus: z.number().int().min(100).max(599).optional(),
  schemaReason: z.enum(['response-shape', 'answers-shape', 'requested-answers']).optional(),
  rejectedCount: z.number().int().min(0).max(MAX_JEV_FAILURE_COUNT).optional(),
  missingCount: z.number().int().min(0).max(MAX_JEV_FAILURE_COUNT).optional(),
}).strict();
/** What one provider call accepted: the deterministic parameters, or the provider default. */
const decodingStage = z.object({ temperature: z.number().optional(), seed: z.number().int().optional(),
  providerDefault: z.literal(true).optional() }).strict();
/** Public, bounded metadata only. No question, candidate text, key or exception. */
export const retrievalObservationSchema = z.object({
  version: z.literal(1), corpusId: z.literal('statutes-canada'),
  backend: z.enum(['vectorize', 'postgres-cosine']), revision: z.string().max(64).nullable(), parserVersion: z.string().max(120).nullable(),
  policy: z.string().max(120), encoderModel: z.string().max(120),
  mode: z.enum(['exact', 'rerank', 'vector-floor', 'hybrid', 'unavailable']),
  decision: z.enum(['answer', 'web', 'refuse', 'error', 'unavailable']),
  languageFilter: z.string().max(16).nullable(), preRefusalTopScore: z.number().finite().nullable(),
  scoreSource: z.enum(['computed', 'cached', 'none']), scoredAt: z.string().datetime().nullable(),
  vectorFloor: z.number().finite().nullable(), candidateCount: z.number().int().nonnegative(), resultCount: z.number().int().nonnegative(),
  cache: z.enum(['disabled', 'miss', 'hit', 'stale', 'bypass']), cacheFailure: z.enum(['read', 'write']).optional(), fallback: z.boolean(),
  providers: z.object({ encoder: providerStatus, vector: providerStatus, reranker: providerStatus, rows: providerStatus }),
  rerankerFailure: rerankerFailureSchema.optional(),
  hybrid: z.object({ interpretation: z.boolean(), lexical: z.boolean(), evidence: z.boolean(),
    evidenceRetry: z.literal(true).optional(),
    /** A supported decision could not be verified against the passage it cites.
     * Set exactly once, at that branch, which refuses instead of failing: the
     * answer is unverifiable, not the provider. Never set for timeouts or
     * provider errors. */
    evidenceUnverified: z.literal(true).optional(),
    /** Why the evidence stage ended without a decision, when it failed. */
    evidenceFailure: providerPhase.optional(),
    /** Path that resolved the searched instrument, when one resolved. */
    scopeSource: z.enum(['named-instrument', 'llm-route', 'containment']).optional(),
    /** Decoding parameters each provider call actually used, one record per call.
     * Separate records keep a later provider-default fallback from erasing an
     * earlier stage's temperature/seed. */
    decoding: z.object({ interpretation: decodingStage.optional(), evidence: decodingStage.optional(),
      evidenceRetry: decodingStage.optional() }).strict().optional(),
    scope: z.enum(['supported', 'outside', 'clarify', 'insufficient']),
    timingsMs: z.object({ interpretation: z.number().nonnegative().optional(), lexical: z.number().nonnegative().optional(),
      rows: z.number().nonnegative().optional(), evidence: z.number().nonnegative().optional() }).optional() }).optional(),
  elapsedMs: z.number().finite().nonnegative(),
});
export type RetrievalObservation = z.infer<typeof retrievalObservationSchema>;
export type RetrievalBackend = RetrievalObservation['backend'];
/** The per-call decoding records of the hybrid JSON stages, keyed by role. */
export type DecodingObservation = NonNullable<NonNullable<RetrievalObservation['hybrid']>['decoding']>;
/** One provider call's decoding record. */
export type DecodingStageObservation = NonNullable<DecodingObservation['interpretation']>;
export const RETRIEVAL_POLICY_VERSION = 'federal-authority-v5-named-statute';

export function retrievalPolicyVersion(backend: string): string {
  return backend === 'vectorize' ? RETRIEVAL_POLICY_VERSION : 'federal-authority-v4-eligible-floor';
}

function observationPolicy(mode: RetrievalObservation['mode'], backend: string): string {
  if (mode === 'exact') return 'exact-citation';
  if (mode === 'unavailable') return 'unavailable';
  return `${backend}:${retrievalPolicyVersion(backend)}`;
}

export async function retrievalTrace(ctx: CorpusContext, query: CorpusQuery, backend: RetrievalBackend,
  mode: RetrievalObservation['mode'], floor: number | null) {
  const started = performance.now();
  const revision = await Promise.resolve(ctx.corpusRevision).catch(() => undefined);
  const revisionKey = revision && revision !== 'unknown' ? revision : null;
  const separator = revisionKey?.indexOf(':') ?? -1;
  const revisionPart = revisionKey === null ? null : separator >= 0 ? revisionKey.slice(0, separator) : revisionKey;
  const parserPart = revisionKey !== null && separator >= 0 ? publishedParserVersion(revisionKey.slice(separator + 1)) : null;
  const observation: RetrievalObservation = {
    version: 1, corpusId: 'statutes-canada', backend,
    revision: revisionPart,
    parserVersion: parserPart,
    policy: observationPolicy(mode, backend), encoderModel: ENCODER_CONTRACT.model,
    mode, decision: 'unavailable', languageFilter: query.language?.toLowerCase() ?? null,
    preRefusalTopScore: null, scoreSource: 'none', scoredAt: null,
    vectorFloor: floor, candidateCount: 0, resultCount: 0,
    cache: mode === 'exact' || ctx.retrievalCacheMode === 'bypass' ? 'bypass' : ctx.cache ? 'miss' : 'disabled', fallback: false,
    providers: { encoder: 'not-called', vector: 'not-called', reranker: ctx.jev?.key ? 'not-called' : 'disabled', rows: 'not-called' }, elapsedMs: 0,
  };
  return {
    revisionKey,
    observation,
    async provider<T>(name: keyof RetrievalObservation['providers'], work: () => Promise<T>): Promise<T> {
      try { const value = await work(); observation.providers[name] = 'ok'; return value; }
      catch (error) { observation.providers[name] = 'error'; throw error; }
    },
    cached(origin: unknown) {
      observation.cache = 'hit';
      const parsed = retrievalObservationSchema.safeParse(origin);
      if (parsed.success && parsed.data.revision === observation.revision && parsed.data.backend === backend &&
          parsed.data.parserVersion === observation.parserVersion &&
          parsed.data.policy === observation.policy && parsed.data.languageFilter === observation.languageFilter &&
          parsed.data.encoderModel === observation.encoderModel) {
        observation.mode = parsed.data.mode;
        observation.preRefusalTopScore = parsed.data.preRefusalTopScore;
        observation.scoreSource = parsed.data.preRefusalTopScore === null ? 'none' : 'cached';
        observation.scoredAt = parsed.data.scoredAt;
        observation.candidateCount = parsed.data.candidateCount;
        observation.fallback = parsed.data.fallback;
      }
    },
    result<T extends unknown[]>(items: T, decision: RetrievalObservation['decision'] = items.length ? 'answer' : 'refuse'): T {
      observation.decision = decision;
      observation.resultCount = items.length;
      return items;
    },
    emit() {
      observation.elapsedMs = performance.now() - started;
      // An optional diagnostics consumer must not change billing or retrieval.
      try { ctx.onRetrieval?.(retrievalObservationSchema.parse(observation)); }
      catch { console.error(JSON.stringify({ event: 'retrieval_observer_failed' })); }
    },
  };
}

/** Isolate observations per HTTP request or MCP tool invocation, even when a
 * context is reused. Consumers receive only metadata produced by the adapter. */
export function observeRetrievalContext(context: CorpusContext) {
  const retrieval: RetrievalObservation[] = [];
  const ctx: CorpusContext = { ...context, onRetrieval: (observation) => {
    retrieval.push(observation);
    context.onRetrieval?.(observation);
  } };
  return { ctx, retrieval };
}
