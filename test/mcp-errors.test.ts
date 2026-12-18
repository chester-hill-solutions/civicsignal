import { describe, expect, it } from 'vitest';
import { AccessError } from '../src/access';
import { UnsupportedCoverageError } from '../src/corpora/registry';
import type { RetrievalObservation } from '../src/corpora/retrieval-observation';
import { RequestInputError } from '../src/http';
import { readProcurementChainTool } from '../src/mcp/procurement';
import { createCivicSignalMcpHandler, toolErrorResult } from '../src/mcp/server';
import { BillableDenied } from '../src/metering';
import { buildBrief } from '../src/routes/brief';
import type { Env } from '../src/types';
import { testD1 } from './helpers/d1';

const observation: RetrievalObservation = {
  version: 1, corpusId: 'statutes-canada', backend: 'vectorize', revision: 'revision-1', parserVersion: null,
  policy: 'exact-citation', encoderModel: 'fixture-encoder', mode: 'exact', decision: 'unavailable',
  languageFilter: null, preRefusalTopScore: null, scoreSource: 'none', scoredAt: null,
  vectorFloor: null, candidateCount: 0, resultCount: 0, cache: 'disabled', fallback: false,
  providers: { encoder: 'not-called', vector: 'not-called', reranker: 'not-called', rows: 'not-called' },
  elapsedMs: 1,
};

/** The mapped error payload as the MCP client receives it. */
function payload(error: unknown, retrieval: RetrievalObservation[] = [observation]) {
  const mapped = toolErrorResult(error, retrieval);
  expect(mapped.isError).toBe(true);
  return JSON.parse(mapped.content[0]?.text ?? '{}') as Record<string, unknown>;
}

async function seedEmptyProcurementGeneration(db: ReturnType<typeof testD1>['db']) {
  await db.prepare(`INSERT INTO procurement_materialization
    (id, generation, generation_id, as_of, archive_sha256, archive_observed_at,
     chain_count, tender_count, award_count, proactive_count, completed_at)
    VALUES (1, 1, 'mcp-missing', '2026-12-01T00:00:00Z', ?, '2026-12-01T00:00:00Z',
      0, 0, 0, 0, '2026-12-01T00:00:00Z')`).bind('a'.repeat(64)).run();
  await db.prepare(`INSERT OR IGNORE INTO procurement_generations
    (generation_id, state, created_at, updated_at, lease_expires_at, published_at, superseded_at)
    VALUES ('mcp-missing', 'published', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', NULL,
      '2026-12-01T00:00:00Z', NULL)`).run();
}

async function rpc(handler: ReturnType<typeof createCivicSignalMcpHandler>, method: string, params?: unknown) {
  const response = await handler.fetch(new Request('https://api.example/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-03-26' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }));
  const text = await response.text();
  const data = response.headers.get('content-type')?.includes('text/event-stream')
    ? text.split('\n').filter((line) => line.startsWith('data: ')).map((line) => line.slice(6)).at(-1)
    : text;
  return data ? JSON.parse(data) as { result?: { isError?: boolean } } : null;
}

describe('MCP tool error mapping', () => {
  it('maps request input errors to INVALID_ARGUMENT with their own status', () => {
    expect(payload(new RequestInputError('Fix the request.')))
      .toMatchObject({ code: 'INVALID_ARGUMENT', status: 400, message: 'Fix the request.' });
    expect(payload(new RequestInputError('The request body is too large.', 413)))
      .toMatchObject({ code: 'INVALID_ARGUMENT', status: 413, message: 'The request body is too large.' });
  });

  it('maps unsupported coverage to UNSUPPORTED_COVERAGE with 501', () => {
    expect(payload(new UnsupportedCoverageError('Provincial filters are unavailable.')))
      .toMatchObject({ code: 'UNSUPPORTED_COVERAGE', status: 501, message: 'Provincial filters are unavailable.' });
  });

  it('maps access errors to their own code, status and deliberate message', () => {
    expect(payload(new AccessError('NOT_FOUND', 'Procurement chain not found.', 404)))
      .toMatchObject({ code: 'NOT_FOUND', status: 404, message: 'Procurement chain not found.' });
    expect(payload(new AccessError('RETRIEVAL_UNAVAILABLE', 'The procurement store is not connected.', 503)))
      .toMatchObject({ code: 'RETRIEVAL_UNAVAILABLE', status: 503, message: 'The procurement store is not connected.' });
    expect(payload(new AccessError('KEY_INVALID', 'The API key is unknown or revoked.', 401)))
      .toMatchObject({ code: 'KEY_INVALID', status: 401, message: 'The API key is unknown or revoked.' });
  });

  it('preserves deliberate billable denials and their body fields', () => {
    const denied = new BillableDenied({ allowed: false, status: 429,
      body: { code: 'FUSE_EXCEEDED', error: 'Monthly usage fuse exceeded', month: '2026-12' } });
    expect(payload(denied))
      .toMatchObject({ code: 'FUSE_EXCEEDED', status: 429, message: 'Monthly usage fuse exceeded', month: '2026-12' });
    const uncoded = new BillableDenied({ allowed: false, status: 503,
      body: { error: 'Usage could not be confirmed.', uncertain: true, operationId: 'op-1' } });
    expect(payload(uncoded))
      .toMatchObject({ code: 'USAGE_UNAVAILABLE', status: 503, message: 'Usage could not be confirmed.', uncertain: true, operationId: 'op-1' });
  });

  it('hides an unrecognized upstream failure behind a generic 503', () => {
    const body = payload(new Error('SECRET UPSTREAM RESPONSE from https://provider.example'));
    expect(body).toMatchObject({ code: 'UPSTREAM_UNAVAILABLE', status: 503, message: 'The retrieval could not complete. Retry later.' });
    expect(JSON.stringify(body)).not.toContain('SECRET UPSTREAM RESPONSE');
    expect(JSON.stringify(body)).not.toContain('provider.example');
  });

  it('carries the bounded retrieval observations unchanged', () => {
    expect(payload(new Error('boom')).retrieval).toEqual([observation]);
  });
});

describe('MCP procurement errors', () => {
  it('reports a missing chain as NOT_FOUND and an absent store as RETRIEVAL_UNAVAILABLE', async () => {
    const d1 = testD1();
    try {
      await seedEmptyProcurementGeneration(d1.db);
      await expect(readProcurementChainTool({ PROCUREMENT_DB: d1.db } as Env, { chainId: 'pchain:missing', language: 'en' }))
        .rejects.toMatchObject({ name: 'AccessError', code: 'NOT_FOUND', status: 404, message: 'Procurement chain not found.' });
    } finally {
      d1.close();
    }
    await expect(readProcurementChainTool({} as Env, { chainId: 'pchain:missing', language: 'en' }))
      .rejects.toMatchObject({ name: 'AccessError', code: 'RETRIEVAL_UNAVAILABLE', status: 503, message: 'The procurement store is not connected.' });
  });

  it('surfaces a missing procurement chain as NOT_FOUND through the registered tool', async () => {
    const d1 = testD1();
    try {
      await seedEmptyProcurementGeneration(d1.db);
      const handler = createCivicSignalMcpHandler({
        request: new Request('https://api.example/mcp'),
        env: { PROCUREMENT_DB: d1.db } as Env,
        ctx: { db: d1.db, fetch, now: () => new Date() },
        retrieveBrief: buildBrief,
        runRetrieval: async (work) => work(),
      });
      const body = await rpc(handler, 'tools/call', { name: 'procurement_chain', arguments: { chainId: 'pchain:missing' } });
      expect(body?.result?.isError).toBe(true);
      expect(JSON.stringify(body)).toContain('"code":"NOT_FOUND"');
      expect(JSON.stringify(body)).toContain('Procurement chain not found.');
      expect(JSON.stringify(body)).toContain('"status":404');
    } finally {
      d1.close();
    }
  });
});
