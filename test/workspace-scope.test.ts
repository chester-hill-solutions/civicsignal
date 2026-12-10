import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiKeyUsageDO } from '@chester-hill-solutions/api-billing/durable-object';
import worker from '../src/index';
import type { Env } from '../src/types';
import { testD1 } from './helpers/d1';
import { prepareWorkspaceKey } from '../src/key-operations';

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
 * Object over in-memory storage, reduced from test/core-openapi.test.ts.
 */
async function setup(limit = 100) {
  const fixture = testD1();
  closed.push(fixture.close);
  fixture.sqlite.prepare('INSERT INTO workspace(id) VALUES(?)').run('customer_kept');
  fixture.sqlite.prepare(`INSERT INTO civic_workspace_billing(workspace_id,plan,fuse_limit,fuse_soft_warn,enabled)
    VALUES(?,'free',?,0,1)`).run('customer_kept', limit);
  const key = prepareWorkspaceKey('customer_kept', 'Workspace scope test');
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
  const names: string[] = [];
  const namespace = {
    idFromName(name: string) { names.push(name); return name; },
    get() { return { async fetch(input: string, init?: RequestInit) { return object.fetch(new Request(input, init)); } }; },
  };
  const env: Env = { CIVIC_DB: fixture.db, API_KEY_USAGE: namespace as unknown as DurableObjectNamespace };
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
  return { ...fixture, env, names, send };
}

type Fixture = Awaited<ReturnType<typeof setup>>;

/** Enable the three source previews and seed one observed edition and event each. */
function seedSourceFeeds(fixture: Fixture) {
  fixture.sqlite.exec(readFileSync('preview/source-feed/migrations/0001_source_feed.sql', 'utf8'));
  const edition = fixture.sqlite.prepare(`INSERT INTO source_feed_editions
    (source, language, edition_id, part, publication_date, observed_at)
    VALUES (?, 'en', ?, ?, '2026-04-25', '2026-04-26T12:00:00.000Z')`);
  edition.run('gazette', 'gazette-1', 'I');
  edition.run('house', 'house-1', null);
  edition.run('senate', 'senate-1', null);
  const event = fixture.sqlite.prepare(`INSERT INTO source_feed_events
    (source, language, edition_id, part, kind, record_id, publication_date, observed_at, citation_url, label)
    VALUES (?, 'en', ?, ?, 'added', ?, '2026-04-25', '2026-04-26T12:00:00.000Z', 'https://example.test/record', 'Label')`);
  event.run('gazette', 'gazette-1', 'I', 'gazette-record');
  event.run('house', 'house-1', null, 'house-record');
  event.run('senate', 'senate-1', null, 'senate-record');
  Object.assign(fixture.env, { GAZETTE_PREVIEW: 'on', GAZETTE_DB: fixture.db, HANSARD_PREVIEW: 'on' });
}

/** Drop request timing telemetry so two equivalent requests compare by contract, not wall clock. */
function stableBody(body: unknown): unknown {
  return JSON.parse(JSON.stringify(body), (key, value) => key === 'elapsedMs' ? undefined : value);
}

function withWorkspace(path: string, workspace = 'customer_kept') {
  return path + (path.includes('?') ? '&' : '?') + 'workspace=' + encodeURIComponent(workspace);
}

const feedPaths = [
  '/api/gazette/changes?language=en&part=I',
  '/api/debates/house/changes?language=en',
  '/api/debates/senate/changes?language=en',
];

describe('workspace scope assertions', () => {
  it('rejects a mismatched workspace with 403 before usage on corpus reads', async () => {
    const fixture = await setup();
    seedSourceFeeds(fixture);
    const paths = [
      '/api/statutes?act=Test+Act&section=1&language=en',
      '/api/changes',
      ...feedPaths,
    ];
    for (const path of paths) {
      const response = await fixture.send(withWorkspace(path, 'another-workspace'));
      expect(response.status, path).toBe(403);
      expect(await response.json(), path).toMatchObject({ code: 'WORKSPACE_MISMATCH' });
    }
    expect(fixture.names).toEqual([]);
  });

  it('returns the same response when the workspace matches', async () => {
    const fixture = await setup();
    seedSourceFeeds(fixture);
    for (const path of ['/api/statutes?act=Test+Act&section=1&language=en', '/api/changes', ...feedPaths]) {
      const plain = await fixture.send(path);
      const scoped = await fixture.send(withWorkspace(path));
      expect(scoped.status, path).toBe(plain.status);
      expect(stableBody(await scoped.json()), path).toEqual(stableBody(await plain.json()));
    }
  });

  it('rejects workspace on a route that is not workspace-scoped', async () => {
    const fixture = await setup();
    const response = await fixture.send(withWorkspace('/api/workspace/record?recordKey=committee%3Ahouse-envi%3Aen'));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: 'INVALID_ARGUMENT', error: 'Unsupported workspace record parameter.',
    });
  });

  it('keeps a bare workspace assertion out of exact-change mode on /api/changes', async () => {
    const fixture = await setup();
    const scoped = await fixture.send(withWorkspace('/api/changes'));
    expect(scoped.status).toBe(200);
    const body = await scoped.json();
    expect(body).toMatchObject({ corpusId: 'statutes-canada', count: 0, after: 0, nextAfter: 0,
      hasMore: false, window: { since: null, until: null } });
    for (const property of ['scope', 'recordedWindow', 'coverage']) expect(body).not.toHaveProperty(property);

    const exact = await fixture.send(withWorkspace('/api/changes?sourceId=acts-fr-481&language=fr'
      + '&recordedSince=2026-10-01T00:00:00.000Z&recordedUntil=2026-10-28T00:00:00.000Z'));
    expect(exact.status).toBe(200);
    expect(await exact.json()).toMatchObject({
      scope: { sourceId: 'acts-fr-481', language: 'fr' },
      recordedWindow: { since: '2026-10-01T00:00:00.000Z', until: '2026-10-28T00:00:00.000Z' },
      coverage: { status: 'observed-only' },
    });
  });
});
