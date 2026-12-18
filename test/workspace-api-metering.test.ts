import { afterEach, describe, expect, it } from 'vitest';
import { drizzle } from 'drizzle-orm/d1';
import { createApiKey, revokeApiKey } from '@chester-hill-solutions/auth-d1';
import { workspaces } from '@chester-hill-solutions/auth-d1/schema';
import { ApiKeyUsageDO, DurableObjectUsageLedger } from '@chester-hill-solutions/api-billing/durable-object';
import worker from '../src/index';
import type { Env } from '../src/types';
import { workspaceBilling } from '../src/access';
import { workspaceApiRequest } from '../services/home/app/workspace-api.server';
import { testD1 } from './helpers/d1';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

const closing: (() => void)[] = [];
afterEach(() => { for (const close of closing.splice(0)) close(); });

interface Storage {
  get(key: string): Promise<unknown>;
  put(key: string | Record<string, unknown>, value?: unknown): Promise<void>;
  transaction<T>(work: (storage: Storage) => Promise<T>): Promise<T>;
}

function localUsageNamespace() {
  const names: string[] = [];
  const objects = new Map<string, { object: ApiKeyUsageDO; entries: Map<string, unknown> }>();
  const namespace = {
    idFromName(name: string) { names.push(name); return name; },
    get(name: string) {
      const existing = objects.get(name);
      if (existing) return { fetch: (input: string, init?: RequestInit) => existing.object.fetch(new Request(input, init)) };
      const entries = new Map<string, unknown>();
      const storage: Storage = {
        async get(key) { return entries.get(key); },
        async put(key, value) {
          if (typeof key === 'string') entries.set(key, value);
          else for (const [entryKey, entryValue] of Object.entries(key)) entries.set(entryKey, entryValue);
        },
        async transaction(work) {
          const before = new Map(entries);
          try { return await work(storage); }
          catch (error) {
            entries.clear();
            for (const [entryKey, entryValue] of before) entries.set(entryKey, entryValue);
            throw error;
          }
        },
      };
      const created = { object: new ApiKeyUsageDO({ storage } as unknown as ConstructorParameters<typeof ApiKeyUsageDO>[0]), entries };
      objects.set(name, created);
      return { fetch: (input: string, init?: RequestInit) => created.object.fetch(new Request(input, init)) };
    },
  };
  return {
    namespace: namespace as unknown as DurableObjectNamespace,
    names,
    receipts() {
      return [...objects.entries()].flatMap(([name, entry]) => [...entry.entries.entries()]
        .filter(([key]) => key.startsWith('operation:month:'))
        .map(([key, value]) => ({ name, key, value })));
    },
  };
}

async function fixture() {
  const store = testD1();
  closing.push(store.close);
  const home = testD1({ schema: '' });
  closing.push(home.close);
  await applyHomeAuthMigrations(home.db);
  const db = drizzle(store.db);
  const ids = ['meter_alpha', 'meter_beta'] as const;
  for (const id of ids) {
    await db.insert(workspaces).values({ id });
    await db.insert(workspaceBilling).values({ workspaceId: id, plan: 'free', fuseLimit: 5,
      fuseSoftWarn: false, enabled: true });
  }
  const keys = Object.fromEntries(await Promise.all(ids.map(async (workspaceId) => {
    const created = await createApiKey(db, { workspaceId, name: 'Local metering fixture',
      capabilities: ['civicsignal.retrieve'], keyPrefix: 'sk_live' });
    return [workspaceId, created] as const;
  }))) as Record<(typeof ids)[number], Awaited<ReturnType<typeof createApiKey>>>;

  store.sqlite.exec(`INSERT INTO corpus_state
    (corpus_id,commit_sha,commit_date,as_of,row_count,last_run_at,parser_version)
    VALUES('statutes-canada','fixture-revision','2026-10-23','2026-10-23',1,
      '2026-10-23T00:00:00Z','statutes-v2')`);
  store.sqlite.exec(`INSERT INTO statute_sections
    (id,corpus_id,act,citation,section,text,source_url,jurisdiction,in_force,language)
    VALUES('acts-en-fixture','statutes-canada','Fixture Act','F-1','1',
      'Locally verified fixture text.','https://example.invalid/F-1/1','CA',1,'en')`);

  const usage = localUsageNamespace();
  const env: Env = { CIVIC_DB: store.db, AUTH_DB: store.db, API_KEY_USAGE: usage.namespace,
    CORPUS_TEXT_MODE: 'd1' };
  const pending = new Set<Promise<unknown>>();
  const context = { waitUntil(task: Promise<unknown>) {
    pending.add(task);
    void task.finally(() => pending.delete(task));
  }, passThroughOnException() {}, props: {} } as ExecutionContext;
  const credentials: Record<string, { id: string; key: string }> =
    Object.fromEntries(ids.map((id) => [id, { id, key: keys[id].rawKey }]));
  const service = { async fetch(request: Request) { return worker.fetch(request, env, context); } };
  const send = async (workspaceId: (typeof ids)[number],
    credentialMap: Record<string, { id: string; key: string }> = credentials) => {
    const request = workspaceApiRequest({ APP_AUTH_DB: home.db, CIVICSIGNAL_API: service,
      WORKSPACE_API_CREDENTIALS: JSON.stringify(credentialMap) }, workspaceId);
    if (!request) throw new Error(`No workspace API credential for ${workspaceId}`);
    const response = await request('/api/workspace/feed');
    await Promise.all([...pending]);
    return response;
  };
  const ledger = new DurableObjectUsageLedger(usage.namespace);
  const count = async (workspaceId: string) => (await ledger.peekMonthly(workspaceId, 5)).count;
  return { db, store, ids, keys, usage, env, send, count };
}

describe('workspace API credentials through actual authentication and metering', () => {
  it('meters concurrent workspace feeds independently, bills each completed retry, and rejects swapped or revoked credentials without charge', async () => {
    const subject = await fixture();

    // A completed successful attempt is one billable unit. A caller retry is a
    // new completed request (not idempotently deduplicated); denied requests do
    // not consume a unit. This is the actual API worker + CHS ledger path.
    const [alpha, beta] = await Promise.all([
      subject.send('meter_alpha'),
      subject.send('meter_beta'),
    ]);
    expect(alpha.status).toBe(200);
    expect(beta.status).toBe(200);
    expect(await alpha.json()).toMatchObject({ records: [] });
    expect(await beta.json()).toMatchObject({ records: [] });
    expect(await subject.count('meter_alpha')).toBe(1);
    expect(await subject.count('meter_beta')).toBe(1);
    expect(subject.usage.names).toContain('customer:meter_alpha');
    expect(subject.usage.names).toContain('customer:meter_beta');
    expect(subject.usage.receipts().map(({ name }) => name).sort()).toEqual([
      'customer:meter_alpha', 'customer:meter_beta',
    ]);

    const retry = await subject.send('meter_alpha');
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ records: [] });
    expect(await subject.count('meter_alpha')).toBe(2);
    expect(await subject.count('meter_beta')).toBe(1);
    expect(subject.usage.receipts()).toHaveLength(3);

    const swappedCredentials = {
      meter_alpha: { id: 'meter_alpha', key: subject.keys.meter_beta.rawKey },
      meter_beta: { id: 'meter_beta', key: subject.keys.meter_alpha.rawKey },
    };
    const swapped = await subject.send('meter_alpha', swappedCredentials);
    const swappedBody = await swapped.json();
    expect.soft(swapped.status).toBe(403);
    expect.soft(swappedBody).toMatchObject({ code: 'WORKSPACE_MISMATCH' });
    expect.soft(await subject.count('meter_alpha')).toBe(2);
    expect.soft(await subject.count('meter_beta')).toBe(1);
    expect.soft(subject.usage.receipts()).toHaveLength(3);

    await revokeApiKey(subject.db, subject.keys.meter_alpha.apiKey.id, 'meter_alpha');
    const revoked = await subject.send('meter_alpha');
    expect(revoked.status).toBe(401);
    expect(await revoked.json()).toMatchObject({ code: 'KEY_INVALID' });
    expect(await subject.count('meter_alpha')).toBe(2);
    expect(await subject.count('meter_beta')).toBe(1);
    expect(subject.usage.receipts()).toHaveLength(3);
  });
});
