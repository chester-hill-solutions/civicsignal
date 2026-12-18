import { readFile } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Vault, createD1VaultStore } from '@chester-hill-solutions/vault/core';
import { applyHomeAuthMigrations, splitSqlStatements } from './helpers/home-migrations';
import {
  issueWorkspaceRetrievalCredential, readWorkspaceCredentialState, resolveWorkspaceApiKey,
  revokeWorkspaceRetrievalCredential, WorkspaceCredentialError, workspaceRetrievalCredentialKey,
} from '../src/admin/workspace-credentials.server';
import { workspaceApiRequestResolved } from '../services/home/app/workspace-api.server';

const masterKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

function faultingDb(db: D1Database, failWhen: (sql: string, params: unknown[]) => boolean): D1Database {
  const wrapStatement = (sql: string, base: D1PreparedStatement) => {
    let params: unknown[] = [];
    let current = base;
    const statement = {
      bind(...values: unknown[]) {
        params = values;
        current = base.bind(...values);
        return statement;
      },
      async first<T = unknown>(colName?: string): Promise<T | null> {
        if (failWhen(sql, params)) throw new Error('injected failure');
        return colName === undefined ? current.first<T>() : current.first<T>(colName);
      },
      async all<T = Record<string, unknown>>() {
        if (failWhen(sql, params)) throw new Error('injected failure');
        return current.all<T>();
      },
      async run<T = Record<string, unknown>>() {
        if (failWhen(sql, params)) throw new Error('injected failure');
        return current.run<T>();
      },
      async raw<T = unknown[]>() {
        if (failWhen(sql, params)) throw new Error('injected failure');
        return current.raw<T>();
      },
    };
    return statement as unknown as D1PreparedStatement;
  };
  return {
    prepare(sql: string) {
      return wrapStatement(sql, db.prepare(sql));
    },
    batch: db.batch.bind(db),
    exec: db.exec.bind(db),
    dump: db.dump.bind(db),
  } as unknown as D1Database;
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('admin workspace retrieval credentials in local Workerd D1', () => {
  let worker: Miniflare;
  let appDb: D1Database;
  let apiDb: D1Database;
  let seed = 0;

  beforeAll(async () => {
    const name = 'admin-workspace-credentials-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: {
        DB: { type: 'd1', id: name + '-app', dev: { remote: false } },
        API_DB: { type: 'd1', id: name + '-api', dev: { remote: false } },
      },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    appDb = await worker.getD1Database('DB', name);
    apiDb = await worker.getD1Database('API_DB', name);
    await applyHomeAuthMigrations(appDb);
    const apiSchema = await readFile('migrations/0005_workspace_auth.sql', 'utf8');
    await apiDb.batch(splitSqlStatements(apiSchema).map(statement => apiDb.prepare(statement)));
  });

  afterAll(async () => { await worker?.dispose(); });

  async function makeWorkspace() {
    const id = 'credential-workspace-' + (++seed);
    await appDb.prepare('INSERT INTO workspace(id,name,slug) VALUES (?,?,?)').bind(id, 'Credential Test', id).run();
    return id;
  }

  function envFor(overrides: Record<string, unknown> = {}) {
    return { APP_AUTH_DB: appDb, API_AUTH_DB: apiDb, VAULT_MASTER_KEY: masterKey, FREE_MONTHLY_ALLOWANCE: '1000', ...overrides };
  }

  async function readVaultSecret(workspaceId: string) {
    const vault = new Vault(createD1VaultStore(appDb), masterKey);
    return vault.getSecret(workspaceId, workspaceRetrievalCredentialKey);
  }

  it('issues, reports metadata without the secret, replaces and revokes a workspace credential', async () => {
    const workspaceId = await makeWorkspace();
    const env = envFor();
    const empty = await readWorkspaceCredentialState(env, workspaceId);
    expect(empty).toMatchObject({ status: 'unconfigured', version: 0, secretPresent: false, audit: [] });

    const issued = await issueWorkspaceRetrievalCredential(env, 'staff-user', {
      workspaceId, reason: 'Enable hosted retrieval', expectedVersion: 0,
    });
    expect(issued).toEqual({ version: 1, changed: true, action: 'credential.issued' });
    const raw = await readVaultSecret(workspaceId);
    expect(raw).toMatch(/^sk_live_/);
    const state = await readWorkspaceCredentialState(env, workspaceId);
    expect(state).toMatchObject({ status: 'active', version: 1, secretPresent: true, updatedBy: 'staff-user' });
    expect(state.displayPrefix).toBe(raw!.slice(0, 16));
    expect(JSON.stringify(state)).not.toContain(raw!);
    const apiRows = await apiDb.prepare('SELECT id,status,capabilities FROM workspace_api_key WHERE workspace_id=?').bind(workspaceId)
      .all<{ id: string; status: string; capabilities: string }>();
    expect(apiRows.results).toHaveLength(1);
    expect(apiRows.results[0]).toMatchObject({ status: 'active', capabilities: '["civicsignal.retrieve"]' });
    expect(await apiDb.prepare('SELECT plan,enabled FROM civic_workspace_billing WHERE workspace_id=?').bind(workspaceId).first())
      .toEqual({ plan: 'free', enabled: 1 });
    const firstKeyId = apiRows.results[0]!.id;

    const replaced = await issueWorkspaceRetrievalCredential(env, 'staff-user', {
      workspaceId, reason: 'Rotate retrieval credential', expectedVersion: 1,
    });
    expect(replaced).toEqual({ version: 2, changed: true, action: 'credential.replaced' });
    const nextRaw = await readVaultSecret(workspaceId);
    expect(nextRaw).toMatch(/^sk_live_/);
    expect(nextRaw).not.toBe(raw);
    expect(await apiDb.prepare('SELECT status FROM workspace_api_key WHERE id=?').bind(firstKeyId).first())
      .toEqual({ status: 'revoked' });
    const activeAfterReplace = await apiDb.prepare("SELECT COUNT(*) AS count FROM workspace_api_key WHERE workspace_id=? AND status='active'")
      .bind(workspaceId).first();
    expect(activeAfterReplace).toEqual({ count: 1 });
    const replacedState = await readWorkspaceCredentialState(env, workspaceId);
    expect(replacedState).toMatchObject({ status: 'active', version: 2, displayPrefix: nextRaw!.slice(0, 16) });
    expect(JSON.stringify(replacedState)).not.toContain(nextRaw!);
    expect(replacedState.audit.map(entry => entry.action)).toEqual(['credential.replaced', 'credential.issued']);
    expect(replacedState.audit[0]!.previousApiKeyId).toBe(firstKeyId);

    const revoked = await revokeWorkspaceRetrievalCredential(env, 'staff-user', {
      workspaceId, reason: 'Remove hosted access', expectedVersion: 2,
    });
    expect(revoked).toEqual({ version: 3, changed: true, action: 'credential.revoked' });
    const revokedState = await readWorkspaceCredentialState(env, workspaceId);
    expect(revokedState).toMatchObject({ status: 'revoked', version: 3, secretPresent: false });
    expect(await readVaultSecret(workspaceId)).toBeNull();
    expect(await apiDb.prepare("SELECT COUNT(*) AS count FROM workspace_api_key WHERE workspace_id=? AND status='active'")
      .bind(workspaceId).first()).toEqual({ count: 0 });
    expect(revokedState.audit.map(entry => entry.action)).toEqual(['credential.revoked', 'credential.replaced', 'credential.issued']);
    await expect(revokeWorkspaceRetrievalCredential(env, 'staff-user', {
      workspaceId, reason: 'Already revoked', expectedVersion: 3,
    })).rejects.toMatchObject({ code: 'not-found' });
  });

  it('rejects stale versions and concurrent writes without losing the working secret', async () => {
    const workspaceId = await makeWorkspace();
    const env = envFor();
    const results = await Promise.allSettled([
      issueWorkspaceRetrievalCredential(env, 'staff-a', { workspaceId, reason: 'First concurrent write', expectedVersion: 0 }),
      issueWorkspaceRetrievalCredential(env, 'staff-b', { workspaceId, reason: 'Second concurrent write', expectedVersion: 0 }),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(result => result.status === 'rejected');
    expect(rejected).toMatchObject({ status: 'rejected', reason: { code: 'stale-version' } });
    const state = await readWorkspaceCredentialState(env, workspaceId);
    expect(state).toMatchObject({ status: 'active', version: 1 });
    const raw = await readVaultSecret(workspaceId);
    expect(raw).toBeTruthy();
    expect(await apiDb.prepare("SELECT COUNT(*) AS count FROM workspace_api_key WHERE workspace_id=? AND status='active'")
      .bind(workspaceId).first()).toEqual({ count: 1 });
    await expect(issueWorkspaceRetrievalCredential(env, 'staff', { workspaceId, reason: 'Stale update', expectedVersion: 0 }))
      .rejects.toMatchObject({ code: 'stale-version' });
  });

  it('compensates a failed vault write so no active API key is left behind', async () => {
    const workspaceId = await makeWorkspace();
    const failingApp = faultingDb(appDb, sql => sql.includes('INSERT INTO "vault_secret"'));
    const env = envFor({ APP_AUTH_DB: failingApp });
    await expect(issueWorkspaceRetrievalCredential(env, 'staff-user', {
      workspaceId, reason: 'Inject vault failure', expectedVersion: 0,
    })).rejects.toMatchObject({ code: 'unavailable' });
    expect(await apiDb.prepare("SELECT COUNT(*) AS count FROM workspace_api_key WHERE workspace_id=? AND status='active'")
      .bind(workspaceId).first()).toEqual({ count: 0 });
    expect(await readCredentialRowCount(workspaceId)).toBe(0);
  });

  it('restores the old key and secret if revoking the previous key fails during replacement', async () => {
    const workspaceId = await makeWorkspace();
    const env = envFor();
    await issueWorkspaceRetrievalCredential(env, 'staff-user', { workspaceId, reason: 'Initial key', expectedVersion: 0 });
    const oldRaw = await readVaultSecret(workspaceId);
    const oldState = await readWorkspaceCredentialState(env, workspaceId);
    const oldKeyId = oldState.apiKeyId!;
    const failingApi = faultingDb(apiDb, (sql, params) => sql.toLowerCase().includes('workspace_api_key')
      && sql.toLowerCase().includes('update') && params.includes(oldKeyId));
    const failingEnv = envFor({ API_AUTH_DB: failingApi });
    await expect(issueWorkspaceRetrievalCredential(failingEnv, 'staff-user', {
      workspaceId, reason: 'Revocation failure injection', expectedVersion: 1,
    })).rejects.toMatchObject({ code: 'unavailable' });
    expect(await readVaultSecret(workspaceId)).toBe(oldRaw);
    const restored = await readWorkspaceCredentialState(env, workspaceId);
    expect(restored).toMatchObject({ status: 'active', version: 1, apiKeyId: oldKeyId });
    expect(restored.audit).toHaveLength(1);
    expect(await apiDb.prepare('SELECT status FROM workspace_api_key WHERE id=?').bind(oldKeyId).first()).toEqual({ status: 'active' });
    expect(await apiDb.prepare("SELECT COUNT(*) AS count FROM workspace_api_key WHERE workspace_id=? AND status='active'")
      .bind(workspaceId).first()).toEqual({ count: 1 });
  });

  it('resolves the current vault secret for runtime requests and falls back to legacy env only when unconfigured', async () => {
    const workspaceId = await makeWorkspace();
    const env = envFor();
    await issueWorkspaceRetrievalCredential(env, 'staff-user', { workspaceId, reason: 'Runtime lookup', expectedVersion: 0 });
    const raw = await readVaultSecret(workspaceId);
    expect(await resolveWorkspaceApiKey(env, workspaceId)).toBe(raw);
    const fetch = vi.fn(async (_input: RequestInfo | URL) => Response.json({ records: [], coverage: [], hiddenExclusionCount: 0, checkedAt: null }));
    const request = await workspaceApiRequestResolved({ ...env, CIVICSIGNAL_API: { fetch } }, workspaceId);
    expect(request).not.toBeNull();
    await request!('/api/workspace/feed');
    expect(fetch).toHaveBeenCalledTimes(1);
    const input = new Request(fetch.mock.calls[0]![0]);
    expect(input.headers.get('authorization')).toBe('Bearer ' + raw);
    expect(input.headers.get('x-civicsignal-workspace')).toBe(workspaceId);
    expect(await resolveWorkspaceApiKey({ ...env, WORKSPACE_STATUTE_LOOKUP_ID: 'legacy-workspace',
      WORKSPACE_STATUTE_LOOKUP_KEY: 'sk_legacy_key' }, 'legacy-workspace')).toBe('sk_legacy_key');
  });

  function readCredentialRowCount(workspaceId: string) {
    return appDb.prepare('SELECT COUNT(*) AS count FROM workspace_retrieval_credential WHERE workspace_id=?')
      .bind(workspaceId).first<{ count: number }>().then(row => row?.count ?? 0);
  }
});
