import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ApiKeyUsageDO } from '@chester-hill-solutions/api-billing/durable-object';
import worker from '../src/index';
import type { Env } from '../src/types';
import { testD1 } from './helpers/d1';
import { prepareWorkspaceKey } from '../src/key-operations';
import { deploymentCapabilities } from '../src/routes/capabilities';
import {
  CORE_OPENAPI_PATH, coreOpenApi,
  coreStatutesResponseSchema, coreBriefResponseSchema, coreChangesResponseSchema,
  coreChatResponseSchema, coreMatchResponseSchema, coreWorkspaceFeedResponseSchema,
  coreWorkspaceRecordResponseSchema, coreWorkspaceRelatedResponseSchema,
} from '../src/routes/core-openapi';

const closed: (() => void)[] = [];
afterEach(() => { for (const close of closed.splice(0)) close(); });

type RequestOptions = { method?: string; body?: string; headers?: Record<string, string> };
interface UsageStorage {
  get(name: string): Promise<unknown>;
  put(name: string | Record<string, unknown>, value?: unknown): Promise<void>;
  list(options: { start?: string; end?: string; prefix?: string; limit?: number }): Promise<Map<string, unknown>>;
  delete(names: string | string[]): Promise<void>;
  transaction<T>(work: (transaction: UsageStorage) => Promise<T>): Promise<T>;
}

/**
 * The minimal serving fixture: one workspace, one key and the real usage Durable
 * Object over in-memory storage, copied from test/endpoints.test.ts because that
 * setup is local to it.
 */
async function setup(limit = 10, overrides: Partial<Env> = {}) {
  const fixture = testD1();
  closed.push(fixture.close);
  fixture.sqlite.prepare('INSERT INTO workspace(id) VALUES(?)').run('customer_kept');
  fixture.sqlite.prepare(`INSERT INTO civic_workspace_billing(workspace_id,plan,fuse_limit,fuse_soft_warn,enabled)
    VALUES(?,'free',?,0,1)`).run('customer_kept', limit);
  const key = prepareWorkspaceKey('customer_kept', 'Core OpenAPI test');
  fixture.sqlite.exec(key.sql);
  const counts = new Map<string, unknown>();
  let currentTransaction = Promise.resolve();
  const storage: UsageStorage = {
    async get(name: string) { return counts.get(name); },
    async put(name: string | Record<string, unknown>, value?: unknown) {
      if (typeof name === 'string') counts.set(name, value);
      else for (const [key, item] of Object.entries(name)) counts.set(key, item);
    },
    async list({ start, end, prefix, limit }) {
      const keys = [...counts.keys()].sort().filter((key) =>
        (start === undefined || key >= start) && (end === undefined || key < end) &&
        (prefix === undefined || key.startsWith(prefix)));
      return new Map(keys.slice(0, limit ?? keys.length).map((key) => [key, counts.get(key)]));
    },
    async delete(names) { for (const name of Array.isArray(names) ? names : [names]) counts.delete(name); },
    async transaction<T>(work: (transaction: UsageStorage) => Promise<T>): Promise<T> {
      const current = currentTransaction;
      let release!: () => void;
      currentTransaction = new Promise<void>((resolve) => { release = resolve; });
      await current;
      const previous = new Map(counts);
      try { return await work(storage); }
      catch (error) { counts.clear(); for (const entry of previous) counts.set(...entry); throw error; }
      finally { release(); }
    },
  };
  const object = new ApiKeyUsageDO({ storage } as unknown as ConstructorParameters<typeof ApiKeyUsageDO>[0]);
  const namespace = {
    idFromName(name: string) { return name; },
    get() { return { async fetch(input: string, init?: RequestInit) { return object.fetch(new Request(input, init)); } }; },
  };
  const env: Env = { CIVIC_DB: fixture.db, API_KEY_USAGE: namespace as unknown as DurableObjectNamespace, ...overrides };
  const tasks: Promise<unknown>[] = [];
  const ctx = { waitUntil(task: Promise<unknown>) { tasks.push(task); }, passThroughOnException() {}, props: {} } as ExecutionContext;
  const send = async (path: string, init: RequestOptions = {}, authenticated = true) => {
    const headers = new Headers(init.headers);
    if (authenticated) headers.set('Authorization', `Bearer ${key.rawKey}`);
    const response = await worker.fetch(new Request('https://example.test' + path, { ...init, headers }), env, ctx);
    await Promise.all(tasks.splice(0));
    return response;
  };
  fixture.sqlite.exec(`INSERT INTO corpus_state(corpus_id,commit_sha,commit_date,as_of,row_count,last_run_at)
    VALUES('statutes-canada','test-revision','2026-10-22','2026-10-22',1,'2026-10-22T00:00:00Z')`);
  fixture.sqlite.exec(`INSERT INTO statute_sections(id,corpus_id,act,citation,section,status,text,source_url,jurisdiction,in_force,language)
    VALUES('acts-en-one','statutes-canada','Test Act','T-1','1','in-force','A verified test provision.',
      'https://example.test/act/1','CA',1,'en')`);
  return { ...fixture, env, key, send };
}

/** The committee preview store, with its own schema, as test/workspace-record.test.ts builds it. */
function committeeFixture() {
  const schema = readFileSync('preview/committees/migrations/0001_committee_preview.sql', 'utf8');
  const fixture = testD1({ schema });
  closed.push(fixture.close);
  return fixture;
}

type JsonSchema = {
  required?: string[];
  properties?: Record<string, { enum?: string[] }>;
};
interface OperationDocument {
  operationId?: string;
  parameters?: unknown[];
  requestBody?: { content?: { 'application/json'?: { schema?: JsonSchema; examples?: Record<string, unknown> } } };
  responses?: Record<string, { content?: { 'application/json'?: { schema?: JsonSchema } } }>;
}

const origin = 'https://example.test';
const document = coreOpenApi(origin);

function operationsOf() {
  return Object.entries(document.paths as unknown as Record<string, Record<string, OperationDocument>>)
    .flatMap(([path, item]) => Object.entries(item).map(([method, operation]) => ({ path, method, operation })));
}

function responseSchema(operation: OperationDocument, status: string) {
  return operation.responses?.[status]?.content?.['application/json']?.schema;
}

function requiredKeys(schema: z.ZodType): string[] {
  return ((z.toJSONSchema(schema) as JsonSchema).required ?? []);
}

const expectedOperations = [
  'GET /api/statutes', 'GET /api/brief', 'GET /api/changes', 'POST /api/chat',
  'POST /api/match', 'GET /api/workspace/feed', 'GET /api/workspace/record', 'GET /api/workspace/related',
];

describe('core OpenAPI document', () => {
  it('serializes as JSON and declares OpenAPI 3.1.0 with all eight operations', () => {
    expect(JSON.parse(JSON.stringify(document)).openapi).toBe('3.1.0');
    const operations = operationsOf();
    expect(operations.map(({ path, method }) => `${method.toUpperCase()} ${path}`).sort())
      .toEqual([...expectedOperations].sort());
    for (const { path, method, operation } of operations) {
      expect(operation.operationId, `${method} ${path}`).toMatch(/^[A-Za-z][A-Za-z0-9]*$/);
    }
    expect(new Set(operations.map(({ operation }) => operation.operationId)).size).toBe(8);
  });

  it('documents every error response with the shared envelope', () => {
    for (const { path, method, operation } of operationsOf()) {
      for (const [status, documented] of Object.entries(operation.responses ?? {})) {
        if (Number(status) < 400) continue;
        const schema = documented.content?.['application/json']?.schema;
        expect(schema?.required, `${method} ${path} ${status}`)
          .toEqual(expect.arrayContaining(['error', 'code', 'correlationId']));
        expect(schema?.properties?.code?.enum?.length, `${method} ${path} ${status}`).toBeGreaterThan(0);
      }
    }
  });

  it('documents the top-level retrieval array exactly where the handler appends it', () => {
    // src/index.ts:133 appends retrieval after the body for the five non-preview
    // operations. The workspace previews return jsonResponse(body) directly
    // (src/index.ts:99-103), so a documented retrieval array there would be a lie.
    const withRetrieval = ['GET /api/statutes', 'GET /api/brief', 'GET /api/changes', 'POST /api/chat', 'POST /api/match'];
    for (const { path, method, operation } of operationsOf()) {
      const id = `${method.toUpperCase()} ${path}`;
      if (withRetrieval.includes(id)) expect(requiredKeysOfResponse(operation, '200'), id).toContain('retrieval');
      else expect(requiredKeysOfResponse(operation, '200'), id).not.toContain('retrieval');
    }
  });

  it('documents the additive closed per-language coverage matrix on the workspace feed', () => {
    const feed = operationsOf().find(({ path, method }) => path === '/api/workspace/feed' && method === 'get')?.operation;
    const schema = JSON.stringify(responseSchema(feed ?? {}, '200'));
    expect(schema).toContain('"languages"');
    expect(schema).toContain('"en"');
    expect(schema).toContain('"fr"');
    expect(schema).toContain('"not-configured"');
    expect(schema).toContain('"producer-language-not-reported"');
    expect(schema).toContain('"coverageThrough"');
    expect(schema).toContain('"knownGapCount"');
  });

  it('documents the optional match language filter with the statute-search enum', () => {
    const match = operationsOf().find(({ path, method }) => path === '/api/match' && method === 'post')?.operation;
    const schema = match?.requestBody?.content?.['application/json']?.schema;
    expect(schema?.properties?.language?.enum).toEqual(['en', 'fr']);
    expect(schema?.required ?? []).not.toContain('language');
  });

  it('documents only error codes the public manifest lists', async () => {
    const manifest = await deploymentCapabilities({}, origin);
    const publicCodes = new Set(manifest.errors.map(({ code }) => code));
    for (const { path, method, operation } of operationsOf()) {
      for (const [status, documented] of Object.entries(operation.responses ?? {})) {
        if (Number(status) < 400) continue;
        for (const code of documented.content?.['application/json']?.schema?.properties?.code?.enum ?? []) {
          expect(publicCodes.has(code), `${method} ${path} ${status} ${code}`).toBe(true);
        }
      }
    }
  });
});

function requiredKeysOfResponse(operation: OperationDocument, status: string): string[] {
  return responseSchema(operation, status)?.required ?? [];
}

describe('core OpenAPI against real responses', () => {
  it('serves the document publicly and equals the emitter', async () => {
    const fixture = await setup();
    const response = await fixture.send(CORE_OPENAPI_PATH, {}, false);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(coreOpenApi(origin));
  });

  it('parses an exact statute lookup with the documented 200 schema', async () => {
    const fixture = await setup();
    const response = await fixture.send('/api/statutes?act=Test+Act&section=1&language=en');
    expect(response.status).toBe(200);
    const parsed = coreStatutesResponseSchema.parse(await response.json());
    expect(parsed.items[0]).toMatchObject({ id: 'acts-en-one', extra: { act: 'Test Act', section: '1', inForce: true } });
  });

  it('parses the change feed with the documented 200 schema', async () => {
    const fixture = await setup();
    fixture.sqlite.exec(`INSERT INTO corpus_changes (corpus_id, change, row_id, instrument, citation,
      section, occurred_at, recorded_at, summary) VALUES ('statutes-canada', 'changed', 'acts-en-one',
      'Test Act', 'T-1', '1', '2026-10-01', '2026-10-22T00:00:00Z', 'full text that must not leave')`);
    const response = await fixture.send('/api/changes?after=0&limit=20');
    expect(response.status).toBe(200);
    const body = await response.json();
    const parsed = coreChangesResponseSchema.parse(body);
    expect(parsed.items).toHaveLength(1);
    expect(parsed).toMatchObject({ after: 0, hasMore: false, window: { since: null, until: null } });
    expect(JSON.stringify(body)).not.toContain('full text that must not leave');
  });

  it('parses the workspace feed with the documented 200 schema', async () => {
    const fixture = await setup();
    fixture.sqlite.exec(`INSERT INTO hansard_speeches(id, corpus_id, speaker, sitting_date, excerpt,
      source_url, search_text) VALUES ('hansard:en:sitting1:turn1', 'hansard-federal', 'A Speaker',
      '2026-11-20', 'Housing supply was discussed in detail.',
      'https://www.ourcommons.ca/DocumentViewer/en/45-1/house/sitting1/hansard#1234',
      'housing supply was discussed')`);
    fixture.env.HANSARD_PREVIEW = 'on';
    const response = await fixture.send('/api/workspace/feed?termEn=housing&language=en&limit=5');
    expect(response.status).toBe(200);
    const body = await response.json();
    const parsed = coreWorkspaceFeedResponseSchema.parse(body);
    expect(parsed.records.map(({ source }) => source)).toContain('hansard');
    expect(parsed.coverage.length).toBe(11);
    expect(parsed.coverage.every(item => item.languages?.en !== undefined && item.languages?.fr !== undefined)).toBe(true);
    // The preview branch does not append the retrieval array (src/index.ts:99-103).
    expect(body).not.toHaveProperty('retrieval');
  });

  it('parses the workspace record with the documented 200 schema', async () => {
    const fixture = await setup();
    const committee = committeeFixture();
    await committee.db.prepare(`INSERT INTO cc_records(session, id, language, kind, chamber, committee_id,
      title, url, status, metadata_json) VALUES ('45-1','house-envi-study-1','en','study','house',
      'house-envi','Cosmetics regulation','https://example.org/study','indexed','{}')`).run();
    fixture.env.COMMITTEE_CORPUS_PREVIEW = 'on';
    fixture.env.COMMITTEE_DB = committee.db;
    const response = await fixture.send('/api/workspace/record?recordKey=' +
      encodeURIComponent('committee:house-envi-study-1:en'));
    expect(response.status).toBe(200);
    const body = await response.json();
    const parsed = coreWorkspaceRecordResponseSchema.parse(body);
    expect(parsed.record).toMatchObject({ recordKey: 'committee:house-envi-study-1:en', kind: 'study' });
    expect(body).not.toHaveProperty('retrieval');
  });

  it('parses the workspace related preview with the documented 200 schema', async () => {
    const fixture = await setup();
    const committee = committeeFixture();
    await committee.db.prepare(`INSERT INTO cc_records(session, id, language, kind, chamber, committee_id,
      title, url, status, metadata_json) VALUES ('45-1','house-hesa-study-1','en','study','house',
      'house-hesa','Cosmetics regulation study','https://example.test/study','indexed',
      '{"publicationDate":"2026-01-02"}')`).run();
    await committee.db.prepare(`INSERT INTO cc_passages(session, language, document_id, position, text)
      VALUES ('45-1','en','house-hesa-study-1',0,
      'The committee studied cosmetics regulation and ingredient labelling.')`).run();
    await committee.db.prepare("INSERT INTO cc_fts(cc_fts) VALUES('rebuild')").run();
    fixture.env.COMMITTEE_CORPUS_PREVIEW = 'on';
    fixture.env.COMMITTEE_DB = committee.db;
    // The route runs for real against D1. Only the external embedding model and
    // Vectorize index are deterministic bindings, because neither is available in
    // a unit test environment.
    const vector = Array.from({ length: 768 }, (_, index) => Math.sin(index));
    fixture.env.AI = { run: async () => ({ data: [{ embedding: vector }] }) } as unknown as Env['AI'];
    fixture.env.VECTORIZE_RELATED = { query: async () => ({ matches: [] }) } as unknown as Env['VECTORIZE_RELATED'];
    const response = await fixture.send('/api/workspace/related?question=What+changed+in+cosmetics+regulation'
      + '&termEn=cosmetic&language=en&limit=5');
    expect(response.status).toBe(200);
    const body = await response.json();
    const parsed = coreWorkspaceRelatedResponseSchema.parse(body);
    expect(parsed.results.some(({ method }) => method === 'lexical')).toBe(true);
    expect(body).not.toHaveProperty('retrieval');
  });
});

describe('core OpenAPI for model-dependent operations', () => {
  // These four cannot run end to end here: they need a live encoder, vector index
  // and generation provider. Their documented schemas are asserted against the
  // response-construction shapes cited in src/routes/core-openapi.ts instead of
  // faked responses, and the document carries request examples.
  it('documents the required keys each constructor always emits', () => {
    expect(requiredKeys(coreStatutesResponseSchema)).toEqual(['items', 'attribution', 'retrieval']);
    expect(requiredKeys(coreBriefResponseSchema)).toEqual(['topic', 'generatedAt', 'scope', 'jurisdiction',
      'riding', 'window', 'news', 'debate', 'legislation', 'bills', 'citation', 'sentiment', 'spread',
      'coverage', 'attribution', 'retrieval']);
    expect(requiredKeys(coreChatResponseSchema)).toEqual(['answer', 'provider', 'model', 'cited', 'scope', 'retrieval']);
    expect(requiredKeys(coreMatchResponseSchema)).toEqual(['matches', 'count', 'corpus', 'retrieval']);
    const chatProperties = Object.keys((z.toJSONSchema(coreChatResponseSchema) as JsonSchema).properties ?? {});
    expect(chatProperties.filter((key) => !requiredKeys(coreChatResponseSchema).includes(key)).sort())
      .toEqual(['generation', 'refusal']);
  });

  it('carries request examples for the model-dependent operations', () => {
    for (const { path, method, operation } of operationsOf()) {
      const id = `${method.toUpperCase()} ${path}`;
      if (!['GET /api/statutes', 'GET /api/brief', 'POST /api/chat', 'POST /api/match'].includes(id)) continue;
      if (method === 'post') {
        const examples = operation.requestBody?.content?.['application/json']?.examples ?? {};
        expect(Object.keys(examples).length, id).toBeGreaterThan(0);
      } else {
        const parameters = (operation.parameters ?? []) as { example?: unknown }[];
        expect(parameters.every((parameter) => parameter.example !== undefined), id).toBe(true);
      }
    }
  });
});