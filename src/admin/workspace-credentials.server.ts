import { createApiKey, revokeApiKey } from '@chester-hill-solutions/auth-d1';
import { Vault, createD1VaultStore } from '@chester-hill-solutions/vault/core';
import { drizzle } from 'drizzle-orm/d1';

export const workspaceRetrievalCredentialKey = 'workspace.retrieval.api_key';

export type WorkspaceCredentialEnv = {
  APP_AUTH_DB?: D1Database;
  API_AUTH_DB?: D1Database;
  VAULT_MASTER_KEY?: string;
  FREE_MONTHLY_ALLOWANCE?: string;
  WORKSPACE_API_CREDENTIALS?: string;
  WORKSPACE_STATUTE_LOOKUP_ID?: string;
  WORKSPACE_STATUTE_LOOKUP_KEY?: string;
};

export type WorkspaceCredentialErrorCode = 'invalid' | 'forbidden' | 'not-found' | 'stale-version' | 'unavailable';

export class WorkspaceCredentialError extends Error {
  readonly code: WorkspaceCredentialErrorCode;
  readonly status: number;
  constructor(code: WorkspaceCredentialErrorCode) {
    super(code);
    this.name = 'WorkspaceCredentialError';
    this.code = code;
    this.status = code === 'invalid' ? 400 : code === 'forbidden' ? 403 : code === 'not-found' ? 404
      : code === 'stale-version' ? 409 : 503;
  }
}

export type WorkspaceCredentialStatus = {
  workspaceId: string;
  workspaceName: string;
  version: number;
  status: 'unconfigured' | 'active' | 'revoked';
  apiKeyId: string | null;
  displayPrefix: string | null;
  updatedBy: string | null;
  updatedAt: number | null;
  reason: string | null;
  secretPresent: boolean;
  vaultUpdatedAt: string | null;
  vaultLastUsedAt: string | null;
  audit: WorkspaceCredentialAuditEntry[];
};

export type WorkspaceCredentialAuditEntry = {
  id: string;
  action: 'credential.issued' | 'credential.replaced' | 'credential.revoked';
  actorUserId: string;
  reason: string;
  apiKeyId: string;
  previousApiKeyId: string | null;
  displayPrefix: string;
  version: number;
  createdAt: number;
};

export type WorkspaceCredentialWorkspace = { id: string; name: string };

type CredentialRow = {
  workspaceId: string;
  apiKeyId: string;
  displayPrefix: string;
  status: 'active' | 'revoked';
  version: number;
  updatedBy: string;
  updatedAt: number;
  reason: string;
};

function exactId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200
    && value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value);
}

function exactReason(value: unknown): string {
  if (typeof value !== 'string') throw new WorkspaceCredentialError('invalid');
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 500) throw new WorkspaceCredentialError('invalid');
  return trimmed;
}

function expectedVersionNumber(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value >= Number.MAX_SAFE_INTEGER) {
    throw new WorkspaceCredentialError('invalid');
  }
  return value;
}

function requireDatabase(value: D1Database | undefined): D1Database {
  if (!value) throw new WorkspaceCredentialError('unavailable');
  return value;
}

function credentialVault(env: WorkspaceCredentialEnv): Vault {
  if (!env.APP_AUTH_DB || !env.VAULT_MASTER_KEY) throw new WorkspaceCredentialError('unavailable');
  try {
    return new Vault(createD1VaultStore(env.APP_AUTH_DB), env.VAULT_MASTER_KEY);
  } catch {
    throw new WorkspaceCredentialError('unavailable');
  }
}

function apiAuthDatabase(env: WorkspaceCredentialEnv): D1Database {
  if (!env.API_AUTH_DB) throw new WorkspaceCredentialError('unavailable');
  return env.API_AUTH_DB;
}

export function legacyWorkspaceApiKey(env: WorkspaceCredentialEnv, workspaceId: string): string | null {
  const parseMap = (value: string | undefined): Record<string, { id: string; key: string }> | null => {
    if (!value) return null;
    try {
      const parsed: unknown = JSON.parse(value);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      const result = Object.create(null) as Record<string, { id: string; key: string }>;
      const seenKeys = new Set<string>();
      for (const [id, candidate] of Object.entries(parsed)) {
        if (!id || id.trim() !== id || !candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return null;
        const item = candidate as Record<string, unknown>;
        if (Object.keys(item).length !== 2 || item.id !== id || typeof item.key !== 'string' || !item.key
          || item.key.trim() !== item.key || /\s/u.test(item.key) || seenKeys.has(item.key)) return null;
        seenKeys.add(item.key);
        result[id] = { id, key: item.key };
      }
      return result;
    } catch {
      return null;
    }
  };
  const configured = env.WORKSPACE_API_CREDENTIALS !== undefined
    ? parseMap(env.WORKSPACE_API_CREDENTIALS) : undefined;
  if (configured !== undefined) {
    if (!configured || !Object.hasOwn(configured, workspaceId)) return null;
    return configured[workspaceId]!.key;
  }
  const legacyKey = env.WORKSPACE_STATUTE_LOOKUP_ID === workspaceId ? env.WORKSPACE_STATUTE_LOOKUP_KEY : undefined;
  return legacyKey && legacyKey.trim() === legacyKey && !/\s/u.test(legacyKey) ? legacyKey : null;
}

export async function resolveWorkspaceApiKey(env: WorkspaceCredentialEnv, workspaceId: string): Promise<string | null> {
  if (env.APP_AUTH_DB && env.VAULT_MASTER_KEY) {
    let vault: Vault;
    try { vault = credentialVault(env); }
    catch { return null; }
    try {
      const stored = await vault.getSecret(workspaceId, workspaceRetrievalCredentialKey);
      if (stored && stored.trim() === stored && !/\s/u.test(stored)) return stored;
    } catch {
      return null;
    }
  }
  return legacyWorkspaceApiKey(env, workspaceId);
}

async function workspaceRow(database: D1Database, workspaceId: string) {
  if (!exactId(workspaceId)) throw new WorkspaceCredentialError('invalid');
  const row = await database.prepare('SELECT name, slug FROM workspace WHERE id = ? COLLATE BINARY')
    .bind(workspaceId).first<{ name: string | null; slug: string | null }>();
  if (!row) throw new WorkspaceCredentialError('not-found');
  return { id: workspaceId, name: row.name ?? workspaceId, slug: row.slug ?? workspaceId };
}

async function readCredentialRow(database: D1Database, workspaceId: string): Promise<CredentialRow | null> {
  return database.prepare(`SELECT workspace_id AS workspaceId, api_key_id AS apiKeyId,
      display_prefix AS displayPrefix, status, version, updated_by AS updatedBy, updated_at AS updatedAt,
      last_reason AS reason
    FROM workspace_retrieval_credential WHERE workspace_id = ? COLLATE BINARY`)
    .bind(workspaceId).first<CredentialRow>();
}

async function readAudit(database: D1Database, workspaceId: string): Promise<WorkspaceCredentialAuditEntry[]> {
  const rows = await database.prepare(`SELECT id, action, actor_user_id AS actorUserId, reason,
      api_key_id AS apiKeyId, previous_api_key_id AS previousApiKeyId, display_prefix AS displayPrefix,
      version, created_at AS createdAt
    FROM workspace_credential_audit WHERE workspace_id = ? COLLATE BINARY
    ORDER BY created_at DESC, id DESC LIMIT 20`).bind(workspaceId).all<WorkspaceCredentialAuditEntry>();
  return rows.results;
}

async function statusFor(env: WorkspaceCredentialEnv, workspaceId: string): Promise<WorkspaceCredentialStatus> {
  const database = requireDatabase(env.APP_AUTH_DB);
  const workspace = await workspaceRow(database, workspaceId);
  const row = await readCredentialRow(database, workspaceId);
  const audit = await readAudit(database, workspaceId);
  let secretPresent = false;
  let vaultUpdatedAt: string | null = null;
  let vaultLastUsedAt: string | null = null;
  try {
    const vault = credentialVault(env);
    const entries = await vault.listSecretMetadata(workspaceId);
    const entry = entries.find(item => item.key === workspaceRetrievalCredentialKey);
    secretPresent = Boolean(entry);
    vaultUpdatedAt = entry?.updatedAt ?? null;
    vaultLastUsedAt = entry?.lastUsedAt ?? null;
  } catch {
    secretPresent = false;
  }
  return {
    workspaceId, workspaceName: workspace.name, version: row?.version ?? 0,
    status: row?.status ?? 'unconfigured', apiKeyId: row?.apiKeyId ?? null,
    displayPrefix: row?.displayPrefix ?? null, updatedBy: row?.updatedBy ?? null,
    updatedAt: row?.updatedAt ?? null, reason: row?.reason ?? null,
    secretPresent, vaultUpdatedAt, vaultLastUsedAt, audit,
  };
}

export async function listCredentialWorkspaces(env: WorkspaceCredentialEnv): Promise<WorkspaceCredentialWorkspace[]> {
  const database = requireDatabase(env.APP_AUTH_DB);
  const rows = await database.prepare('SELECT id, COALESCE(name, id) AS name FROM workspace ORDER BY name, id LIMIT 200').all<WorkspaceCredentialWorkspace>();
  return rows.results;
}

export async function readWorkspaceCredentialState(env: WorkspaceCredentialEnv, workspaceId: string): Promise<WorkspaceCredentialStatus> {
  if (!exactId(workspaceId)) throw new WorkspaceCredentialError('invalid');
  return statusFor(env, workspaceId);
}

async function ensureApiWorkspaceAndBilling(env: WorkspaceCredentialEnv, workspace: { id: string; name: string; slug: string }) {
  const apiDb = apiAuthDatabase(env);
  await apiDb.prepare(`INSERT INTO workspace(id, name, slug) VALUES (?, ?, ?)
    ON CONFLICT(id) DO NOTHING`).bind(workspace.id, workspace.name, workspace.slug).run();
  const configuredLimit = Number(env.FREE_MONTHLY_ALLOWANCE);
  const fuseLimit = Number.isSafeInteger(configuredLimit) && configuredLimit > 0 ? configuredLimit : 1000;
  await apiDb.prepare(`INSERT INTO civic_workspace_billing(workspace_id, plan, fuse_limit, enabled)
    VALUES (?, 'free', ?, 1) ON CONFLICT(workspace_id) DO NOTHING`).bind(workspace.id, fuseLimit).run();
}

async function acquireCredentialLock(database: D1Database, workspaceId: string, actor: string): Promise<string> {
  const token = crypto.randomUUID();
  const now = Date.now();
  const result = await database.prepare(`INSERT INTO workspace_credential_lock
    (workspace_id, lock_token, actor_user_id, expires_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(workspace_id) DO UPDATE SET lock_token = excluded.lock_token,
      actor_user_id = excluded.actor_user_id, expires_at = excluded.expires_at
    WHERE workspace_credential_lock.expires_at <= ?`).bind(workspaceId, token, actor, now + 60_000, now).run();
  if (result.meta.changes !== 1) throw new WorkspaceCredentialError('stale-version');
  return token;
}

async function releaseCredentialLock(database: D1Database, workspaceId: string, token: string) {
  try {
    await database.prepare('DELETE FROM workspace_credential_lock WHERE workspace_id = ? AND lock_token = ?')
      .bind(workspaceId, token).run();
  } catch { /* the short lease expires on its own */ }
}

async function compensateReplacement(env: WorkspaceCredentialEnv, workspaceId: string, vault: Vault,
  previous: CredentialRow | null, previousSecret: string | null, newApiKeyId: string, newVersion: number) {
  const database = requireDatabase(env.APP_AUTH_DB);
  const apiDb = apiAuthDatabase(env);
  try {
    if (previousSecret !== null) await vault.setSecret(workspaceId, workspaceRetrievalCredentialKey, previousSecret);
    else await vault.deleteSecret(workspaceId, workspaceRetrievalCredentialKey);
  } catch { /* preserve the best recovery possible */ }
  try { await revokeApiKey(drizzle(apiDb) as never, newApiKeyId, workspaceId); } catch { /* best effort */ }
  try {
    if (previous) {
      await database.prepare(`UPDATE workspace_retrieval_credential
        SET api_key_id = ?, display_prefix = ?, status = ?, version = ?, updated_by = ?, updated_at = ?, last_reason = ?
        WHERE workspace_id = ? AND version = ?`).bind(previous.apiKeyId, previous.displayPrefix, previous.status,
          previous.version, previous.updatedBy, previous.updatedAt, previous.reason, workspaceId, newVersion).run();
    } else {
      await database.prepare('DELETE FROM workspace_retrieval_credential WHERE workspace_id = ? AND version = ?')
        .bind(workspaceId, newVersion).run();
    }
  } catch { /* best effort; stale concurrent change is left visible */ }
}

export async function issueWorkspaceRetrievalCredential(env: WorkspaceCredentialEnv, actor: string,
  input: { workspaceId: string; reason: string; expectedVersion: number }): Promise<{ version: number; changed: true; action: 'credential.issued' | 'credential.replaced' }> {
  if (!exactId(actor) || actor.length > 200) throw new WorkspaceCredentialError('invalid');
  const workspaceId = input.workspaceId;
  if (!exactId(workspaceId)) throw new WorkspaceCredentialError('invalid');
  const reason = exactReason(input.reason);
  const expectedVersion = expectedVersionNumber(input.expectedVersion);
  const database = requireDatabase(env.APP_AUTH_DB);
  apiAuthDatabase(env);
  const workspace = await workspaceRow(database, workspaceId);
  const lockToken = await acquireCredentialLock(database, workspaceId, actor);
  try {
  const previous = await readCredentialRow(database, workspaceId);
  const currentVersion = previous?.version ?? 0;
  if (currentVersion !== expectedVersion) throw new WorkspaceCredentialError('stale-version');
  const vault = credentialVault(env);
  const previousSecret = await vault.getSecret(workspaceId, workspaceRetrievalCredentialKey);
  await ensureApiWorkspaceAndBilling(env, workspace);
  const created = await createApiKey(drizzle(apiAuthDatabase(env)) as never, {
    workspaceId, name: 'CivicSignal retrieval', capabilities: ['civicsignal.retrieve'],
    createdByUserId: actor, keyPrefix: 'sk_live',
  });
  if (!created.rawKey || created.rawKey.trim() !== created.rawKey || /\s/u.test(created.rawKey)) {
    try { await revokeApiKey(drizzle(apiAuthDatabase(env)) as never, created.apiKey.id, workspaceId); } catch { /* best effort */ }
    throw new WorkspaceCredentialError('unavailable');
  }
  const version = currentVersion + 1;
  const updatedAt = Date.now();
  try {
    await vault.setSecret(workspaceId, workspaceRetrievalCredentialKey, created.rawKey);
  } catch {
    try { await revokeApiKey(drizzle(apiAuthDatabase(env)) as never, created.apiKey.id, workspaceId); } catch { /* best effort */ }
    throw new WorkspaceCredentialError('unavailable');
  }
  let committed = false;
  try {
    if (previous) {
      const result = await database.prepare(`UPDATE workspace_retrieval_credential
        SET api_key_id = ?, display_prefix = ?, status = 'active', version = ?, updated_by = ?, updated_at = ?, last_reason = ?
        WHERE workspace_id = ? AND version = ?`).bind(created.apiKey.id, created.apiKey.displayPrefix, version,
          actor, updatedAt, reason, workspaceId, expectedVersion).run();
      if (result.meta.changes !== 1) throw new WorkspaceCredentialError('stale-version');
    } else {
      try {
        await database.prepare(`INSERT INTO workspace_retrieval_credential
          (workspace_id, api_key_id, display_prefix, status, version, updated_by, updated_at, last_reason)
          VALUES (?, ?, ?, 'active', ?, ?, ?, ?)`).bind(workspaceId, created.apiKey.id,
            created.apiKey.displayPrefix, version, actor, updatedAt, reason).run();
      } catch {
        throw new WorkspaceCredentialError('stale-version');
      }
    }
    committed = true;
  } catch (error) {
    await compensateReplacement(env, workspaceId, vault, previous, previousSecret, created.apiKey.id, version);
    if (error instanceof WorkspaceCredentialError) throw error;
    throw new WorkspaceCredentialError('unavailable');
  }
  if (committed && previous?.status === 'active' && previous.apiKeyId !== created.apiKey.id) {
    let revoked = false;
    try { revoked = await revokeApiKey(drizzle(apiAuthDatabase(env)) as never, previous.apiKeyId, workspaceId); }
    catch { revoked = false; }
    if (!revoked) {
      await compensateReplacement(env, workspaceId, vault, previous, previousSecret, created.apiKey.id, version);
      throw new WorkspaceCredentialError('unavailable');
    }
  }
  const action = previous?.status === 'active' ? 'credential.replaced' : 'credential.issued';
  await database.prepare(`INSERT INTO workspace_credential_audit
    (id, workspace_id, action, actor_user_id, reason, api_key_id, previous_api_key_id, display_prefix, version, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(crypto.randomUUID(), workspaceId, action, actor, reason,
      created.apiKey.id, previous?.apiKeyId ?? null, created.apiKey.displayPrefix, version, updatedAt).run();
  return { version, changed: true, action };
  } finally {
    await releaseCredentialLock(database, workspaceId, lockToken);
  }
}

export async function revokeWorkspaceRetrievalCredential(env: WorkspaceCredentialEnv, actor: string,
  input: { workspaceId: string; reason: string; expectedVersion: number }): Promise<{ version: number; changed: true; action: 'credential.revoked' }> {
  if (!exactId(actor) || actor.length > 200) throw new WorkspaceCredentialError('invalid');
  const workspaceId = input.workspaceId;
  if (!exactId(workspaceId)) throw new WorkspaceCredentialError('invalid');
  const reason = exactReason(input.reason);
  const expectedVersion = expectedVersionNumber(input.expectedVersion);
  const database = requireDatabase(env.APP_AUTH_DB);
  apiAuthDatabase(env);
  await workspaceRow(database, workspaceId);
  const lockToken = await acquireCredentialLock(database, workspaceId, actor);
  try {
  const previous = await readCredentialRow(database, workspaceId);
  if (!previous || previous.status !== 'active') throw new WorkspaceCredentialError('not-found');
  if (previous.version !== expectedVersion) throw new WorkspaceCredentialError('stale-version');
  const vault = credentialVault(env);
  let previousSecret: string | null = null;
  try { previousSecret = await vault.getSecret(workspaceId, workspaceRetrievalCredentialKey); }
  catch { throw new WorkspaceCredentialError('unavailable'); }
  try { await vault.deleteSecret(workspaceId, workspaceRetrievalCredentialKey); }
  catch { throw new WorkspaceCredentialError('unavailable'); }
  try {
    const revoked = await revokeApiKey(drizzle(apiAuthDatabase(env)) as never, previous.apiKeyId, workspaceId);
    if (!revoked) {
      if (previousSecret !== null) await vault.setSecret(workspaceId, workspaceRetrievalCredentialKey, previousSecret);
      throw new WorkspaceCredentialError('not-found');
    }
  } catch (error) {
    if (error instanceof WorkspaceCredentialError) throw error;
    try { if (previousSecret !== null) await vault.setSecret(workspaceId, workspaceRetrievalCredentialKey, previousSecret); }
    catch { /* best effort */ }
    throw new WorkspaceCredentialError('unavailable');
  }
  const version = previous.version + 1;
  const updatedAt = Date.now();
  const result = await database.prepare(`UPDATE workspace_retrieval_credential
    SET status = 'revoked', version = ?, updated_by = ?, updated_at = ?, last_reason = ?
    WHERE workspace_id = ? AND status = 'active' AND version = ?`).bind(version, actor, updatedAt, reason,
      workspaceId, previous.version).run();
  if (result.meta.changes !== 1) throw new WorkspaceCredentialError('stale-version');
  await database.prepare(`INSERT INTO workspace_credential_audit
    (id, workspace_id, action, actor_user_id, reason, api_key_id, previous_api_key_id, display_prefix, version, created_at)
    VALUES (?, ?, 'credential.revoked', ?, ?, ?, NULL, ?, ?, ?)`).bind(crypto.randomUUID(), workspaceId,
      actor, reason, previous.apiKeyId, previous.displayPrefix, version, updatedAt).run();
  return { version, changed: true, action: 'credential.revoked' };
  } finally {
    await releaseCredentialLock(database, workspaceId, lockToken);
  }
}
