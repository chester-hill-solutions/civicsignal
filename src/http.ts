import { z } from 'zod';
import type { Env } from './types';
import type { RetrievalObservation } from './corpora/retrieval-observation';
import {
  GENERATION_VALIDATION_CODES, isByokProvider, isGenerationValidationCode, PROVIDERS,
  type ByokProvider, type GenerationFailure,
} from './byok';
import { securityHeaders } from './security-headers';

export { securityHeaders } from './security-headers';

/** CORS + security headers, in one place so every route agrees. */
export function resolveCorsOrigin(
  env: Env,
  origin: string | null,
): { allowOrigin: string; allowCredentials: boolean } {
  const allowlist = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (allowlist.length === 0) {
    return { allowOrigin: origin ?? '*', allowCredentials: false };
  }
  if (origin && allowlist.includes(origin)) {
    return { allowOrigin: origin, allowCredentials: true };
  }
  return { allowOrigin: allowlist[0] ?? '*', allowCredentials: false };
}

export function corsHeaders(
  env: Env,
  origin: string | null,
  correlationId: string,
): Record<string, string> {
  const cors = resolveCorsOrigin(env, origin);
  return {
    'Access-Control-Allow-Origin': cors.allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'Accept, Content-Type, Authorization, X-Api-Key, X-Correlation-ID, X-CivicSignal-BYOK-Provider, X-CivicSignal-BYOK-Key, X-CivicSignal-Evaluation, Mcp-Method, Mcp-Name, Mcp-Protocol-Version',
    'Vary': 'Origin',
    'Access-Control-Max-Age': '86400',
    ...(cors.allowCredentials ? { 'Access-Control-Allow-Credentials': 'true' } : {}),
    'X-Correlation-ID': correlationId,
    ...securityHeaders(),
  };
}

/** Fill any missing shared security headers without replacing route-specific ones. */
export function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(securityHeaders())) {
    if (!headers.has(name)) headers.set(name, value);
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** A malformed or oversized caller body, safe to expose without logging input. */
export class RequestInputError extends Error {
  constructor(message: string, readonly status: 400 | 413 = 400) {
    super(message);
    this.name = 'RequestInputError';
  }
}

/** Bound bytes before decoding, including when Content-Length is absent or false. */
export async function readRequestBytes(request: Pick<Request, 'headers' | 'body'>, maxBytes: number, missingBody: string) {
  const length = request.headers.get('content-length');
  if (length !== null && Number(length) > maxBytes) {
    throw new RequestInputError(`The request body must not exceed ${maxBytes} bytes.`, 413);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new RequestInputError(missingBody);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new RequestInputError(`The request body must not exceed ${maxBytes} bytes.`, 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function readJsonBody(request: Pick<Request, 'headers' | 'body'>, maxBytes = 128 * 1024): Promise<unknown> {
  const bytes = await readRequestBytes(request, maxBytes, 'The body must be JSON.');
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes)) as unknown;
  } catch {
    throw new RequestInputError('The body must be valid UTF-8 JSON.');
  }
}

export function jsonResponse(
  body: unknown,
  env: Env,
  origin: string | null,
  correlationId: string,
  status = 200,
): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      'content-type': 'application/json; charset=UTF-8',
      ...corsHeaders(env, origin, correlationId),
    },
  });
}

/** Every bounded failure phase a provider exchange can report. */
const GENERATION_PHASES: readonly GenerationFailure['phase'][] = [
  'request-serialization', 'transport', 'upstream-http', 'response-body',
  'response-parse', 'timeout', 'cancelled', 'response-validation',
];
/** The accepted provider names, taken from the runtime registry so they cannot drift. */
const GENERATION_PROVIDERS = Object.keys(PROVIDERS) as ByokProvider[];

/**
 * The public error body: one envelope for route errors and billing denials.
 *
 * Route errors always carry a timestamp. Billing denials are answered before a
 * route runs: they carry no timestamp and add the usage fields only when a fuse
 * or ledger outcome provides them. The OpenAPI emitters narrow `code` per
 * route family by extending this schema.
 */
export const ErrorEnvelopeSchema = z.strictObject({
  error: z.string(),
  code: z.string(),
  correlationId: z.string(),
  timestamp: z.number().int().optional()
    .describe('Always present on route errors; absent on billing denials.'),
  retrieval: z.array(z.unknown()).optional()
    .describe('Bounded retrieval observations, when the request reached retrieval.'),
  generation: z.strictObject({
    provider: z.enum(GENERATION_PROVIDERS),
    phase: z.enum(GENERATION_PHASES),
    upstreamStatus: z.number().int().min(100).max(599).optional(),
    validationCode: z.enum(GENERATION_VALIDATION_CODES).optional()
      .describe('Present only when phase is response-validation.'),
  }).optional().describe('Safe BYOK generation failure details.'),
  count: z.number().int().optional().describe('Billing denial only: units counted in the billing month.'),
  limit: z.number().int().optional().describe('Billing denial only: the enforced monthly allowance.'),
  month: z.string().optional().describe('Billing denial only: the UTC billing month, YYYY-MM.'),
  operationId: z.string().optional().describe('Billing denial only: retain it to reconcile usage.'),
  uncertain: z.boolean().optional().describe('Billing denial only: a unit may already have been committed.'),
});
export type ErrorEnvelope = z.output<typeof ErrorEnvelopeSchema>;

export function errorResponse(
  code: string,
  message: string,
  env: Env,
  origin: string | null,
  correlationId: string,
  status = 400,
  retrieval?: readonly RetrievalObservation[],
  generation?: GenerationFailure,
): Response {
  // Copy only the bounded public contract, never Error fields or provider data.
  const safeGeneration = generation && isByokProvider(generation.provider) && GENERATION_PHASES.includes(generation.phase)
    ? { generation: { provider: generation.provider, phase: generation.phase,
      ...(typeof generation.upstreamStatus === 'number' && Number.isInteger(generation.upstreamStatus) &&
        generation.upstreamStatus >= 100 && generation.upstreamStatus <= 599 ? { upstreamStatus: generation.upstreamStatus } : {}),
      // Closed-enum diagnostic code, validation failures only. Unknown or
      // non-enum values are dropped, never passed through.
      ...(generation.phase === 'response-validation' && isGenerationValidationCode(generation.validationCode)
        ? { validationCode: generation.validationCode } : {}) } }
    : {};
  return jsonResponse(
    { error: message, code, correlationId, timestamp: Date.now(), ...(retrieval ? { retrieval } : {}), ...safeGeneration },
    env,
    origin,
    correlationId,
    status,
  );
}

export function newCorrelationId(): string {
  return `req_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}
