import type { CapabilityId } from '@chester-hill-solutions/auth';
import {
  createApiKey, listApiKeys, revokeApiKey, type WorkspaceApiKeyRow,
} from '@chester-hill-solutions/auth-d1';
import { drizzle } from 'drizzle-orm/d1';
import { RETRIEVE_CAPABILITY } from '../../../src/access';
import {
  consumeRateLimit, rateLimitKey, rateLimitRetryAfter,
} from '../../../src/web/auth.server';

/** Hard cap on active (not expired) keys per workspace. */
export const MAX_ACTIVE_KEYS = 10;
/** Temporary keys live between one hour and thirty days. */
export const MIN_TEMPORARY_KEY_MS = 60 * 60 * 1000;
export const MAX_TEMPORARY_KEY_MS = 30 * 24 * 60 * 60 * 1000;
/** Rotation overlap: a day by default, three days at most, zero revokes. */
export const DEFAULT_ROTATE_OVERLAP_HOURS = 24;
export const MAX_ROTATE_OVERLAP_HOURS = 72;
/** Audit rows older than this are pruned opportunistically on each write. */
export const AUDIT_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

export type KeyKind = 'server' | 'temporary';
export type KeySummaryKind = KeyKind | 'legacy';
export type KeySummaryStatus = 'active' | 'expired' | 'revoked';
export type KeyAuditAction = 'mint' | 'revoke' | 'rotate';

export type KeyErrorCode =
  | 'not-found'
  | 'workspace-disabled'
  | 'invalid-name'
  | 'invalid-expiry'
  | 'invalid-key'
  | 'key-limit'
  | 'limited'
  | 'unavailable';

export class KeyStoreError extends Error {
  constructor(
    readonly code: KeyErrorCode,
    message: string,
    readonly status: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'KeyStoreError';
  }
}

/**
 * The two databases key management touches, injected so the module is
 * unit-testable. In Home they are the API_AUTH_DB and APP_AUTH_DB bindings.
 */
export type KeyStore = {
  /** API_AUTH_DB (civicsignal-api-auth): workspace_api_key and civic_workspace_billing. */
  keys: D1Database;
  /** APP_AUTH_DB (civicsignal-app-auth): auth_rate_limit counters and workspace_key_audit. */
  app: D1Database;
};

/** Caller identity is already authorized by the route (requireWorkspace). */
export type KeyActor = {
  workspaceId: string;
  actorUserId: string;
  sourceIp: string | null;
};

export type MintKeyInput = KeyActor & {
  name: string;
  kind: KeyKind;
  /** Epoch ms; required for temporary keys, rejected for server keys. */
  expiresAt?: number | null;
};

export type RevokeKeyInput = KeyActor & { keyId: string };
export type RotateKeyInput = KeyActor & { keyId: string; overlapHours?: number };

/**
 * The one-time reveal. The raw key exists only here: no loader returns it and
 * no column stores it.
 */
export type KeyReveal = {
  id: string;
  name: string;
  displayPrefix: string;
  kind: KeyKind;
  capabilities: [CapabilityId];
  createdAt: number;
  expiresAt: number | null;
  rawKey: string;
};

/** The explicit projection that may leave this module for a list surface. */
export type KeySummary = {
  id: string;
  name: string;
  displayPrefix: string;
  kind: KeySummaryKind;
  status: KeySummaryStatus;
  capabilities: string[];
  createdAt: number;
  expiresAt: number | null;
  lastUsedAt: number | null;
};

const unavailable = () => new KeyStoreError('unavailable', 'Key management is temporarily unavailable.', 503);
const notFound = () => new KeyStoreError('not-found', 'The key was not found.', 404);
const keyLimit = () => new KeyStoreError('key-limit', 'This workspace already has the maximum number of active keys.', 409);
const invalidExpiry = () => new KeyStoreError('invalid-expiry', 'The key expiry is invalid.', 400);

function epochMs(value: Date | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.getTime() : Number(value);
}

function kindOf(displayPrefix: string): KeySummaryKind {
  if (displayPrefix.startsWith('sk_temp_')) return 'temporary';
  if (displayPrefix.startsWith('sk_live_')) return 'server';
  return 'legacy';
}

/** The audit vocabulary has no legacy kind; anything not temporary is server. */
function auditKind(kind: KeySummaryKind): KeyKind {
  return kind === 'temporary' ? 'temporary' : 'server';
}

function validateName(raw: string): string {
  const name = raw.trim();
  if (name.length < 1 || name.length > 200 || /[\u0000-\u001f\u007f]/u.test(name)) {
    throw new KeyStoreError('invalid-name', 'The key name must contain 1 to 200 printable characters.', 400);
  }
  return name;
}

function validateKeyId(raw: string): string {
  const keyId = raw.trim();
  if (!keyId || keyId.length > 200) {
    throw new KeyStoreError('invalid-key', 'The key id is invalid.', 400);
  }
  return keyId;
}

function validateExpiry(kind: KeyKind, expiresAt: number | null | undefined, now: number): number | null {
  if (kind === 'server') {
    if (expiresAt !== undefined && expiresAt !== null) throw invalidExpiry();
    return null;
  }
  if (expiresAt === undefined || expiresAt === null || !Number.isInteger(expiresAt) ||
      expiresAt <= now || expiresAt < now + MIN_TEMPORARY_KEY_MS || expiresAt > now + MAX_TEMPORARY_KEY_MS) {
    throw invalidExpiry();
  }
  return expiresAt;
}

async function assertBillingEnabled(keys: D1Database, workspaceId: string): Promise<void> {
  const row = await keys.prepare('SELECT enabled FROM civic_workspace_billing WHERE workspace_id = ?')
    .bind(workspaceId).first<{ enabled: number }>().catch(() => { throw unavailable(); });
  if (!row || !row.enabled) {
    throw new KeyStoreError('workspace-disabled', 'The workspace is unavailable.', 403);
  }
}

/** Active means status active and not past a recorded expiry. */
async function activeKeyCount(keys: D1Database, workspaceId: string, now: number): Promise<number> {
  const row = await keys.prepare(`SELECT count(*) AS count FROM workspace_api_key
    WHERE workspace_id = ? AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)`)
    .bind(workspaceId, now).first<{ count: number }>();
  return row?.count ?? 0;
}

function auditStatement(app: D1Database, row: {
  workspaceId: string; keyId: string; actorUserId: string; action: KeyAuditAction;
  keyKind: KeyKind; sourceIp: string | null; createdAt: number;
}): D1PreparedStatement {
  return app.prepare(`INSERT INTO workspace_key_audit
    (id, workspace_id, key_id, actor_user_id, action, key_kind, source_ip, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(crypto.randomUUID(), row.workspaceId, row.keyId, row.actorUserId, row.action,
      row.keyKind, row.sourceIp, row.createdAt);
}

function pruneAuditStatement(app: D1Database, workspaceId: string, now: number): D1PreparedStatement {
  return app.prepare('DELETE FROM workspace_key_audit WHERE workspace_id = ? AND created_at < ?')
    .bind(workspaceId, now - AUDIT_RETENTION_MS);
}

async function writeAudit(app: D1Database, statements: D1PreparedStatement[], workspaceId: string, now: number): Promise<void> {
  await app.batch([...statements, pruneAuditStatement(app, workspaceId, now)]);
}

async function enforceMintLimits(app: D1Database, input: { actorUserId: string; workspaceId: string }): Promise<void> {
  try {
    const decisions = await Promise.all([
      consumeRateLimit(app, { bucket: 'workspace-key-mint-actor',
        key: await rateLimitKey('key-mint-actor', input.actorUserId), limit: 5, windowSeconds: 60 * 60 }),
      consumeRateLimit(app, { bucket: 'workspace-key-mint-workspace',
        key: await rateLimitKey('key-mint-workspace', input.workspaceId), limit: 10, windowSeconds: 24 * 60 * 60 }),
    ]);
    const retryAfter = rateLimitRetryAfter(decisions);
    if (retryAfter !== null) {
      throw new KeyStoreError('limited', 'Too many key changes. Try again later.', 429, retryAfter);
    }
  } catch (error) {
    if (error instanceof KeyStoreError) throw error;
    throw unavailable();
  }
}

async function enforceRevokeLimits(app: D1Database, actorUserId: string): Promise<void> {
  try {
    const decision = await consumeRateLimit(app, { bucket: 'workspace-key-revoke-actor',
      key: await rateLimitKey('key-revoke-actor', actorUserId), limit: 30, windowSeconds: 60 * 60 });
    if (!decision.allowed) {
      throw new KeyStoreError('limited', 'Too many key changes. Try again later.', 429, decision.retryAfterSeconds);
    }
  } catch (error) {
    if (error instanceof KeyStoreError) throw error;
    throw unavailable();
  }
}

function summarize(row: WorkspaceApiKeyRow, expiresAt: number | null, now: number): KeySummary {
  const status: KeySummaryStatus = row.status === 'revoked'
    ? 'revoked'
    : expiresAt !== null && expiresAt <= now ? 'expired' : 'active';
  return {
    id: row.id,
    name: row.name,
    displayPrefix: row.displayPrefix,
    kind: kindOf(row.displayPrefix),
    status,
    capabilities: [...row.capabilities],
    createdAt: epochMs(row.createdAt) ?? 0,
    expiresAt,
    lastUsedAt: epochMs(row.lastUsedAt),
  };
}

function reveal(result: { apiKey: WorkspaceApiKeyRow; rawKey: string }, kind: KeyKind, expiresAt: number | null): KeyReveal {
  return {
    id: result.apiKey.id,
    name: result.apiKey.name,
    displayPrefix: result.apiKey.displayPrefix,
    kind,
    capabilities: [RETRIEVE_CAPABILITY],
    createdAt: epochMs(result.apiKey.createdAt) ?? Date.now(),
    expiresAt,
    rawKey: result.rawKey,
  };
}

/**
 * List a workspace's keys through an explicit projection. listApiKeys returns
 * whole rows including key_hash, so the hash is dropped here and never
 * reaches a loader, an action or the page.
 */
export async function listWorkspaceKeys(store: KeyStore, workspaceId: string): Promise<KeySummary[]> {
  const now = Date.now();
  try {
    const rows = await listApiKeys(drizzle(store.keys), workspaceId);
    if (rows.length === 0) return [];
    const expiries = await store.keys
      .prepare('SELECT id, expires_at FROM workspace_api_key WHERE workspace_id = ?')
      .bind(workspaceId).all<{ id: string; expires_at: number | null }>();
    const byId = new Map(expiries.results.map(row => [row.id, row.expires_at]));
    return rows.map(row => summarize(row, byId.get(row.id) ?? null, now));
  } catch {
    throw unavailable();
  }
}

/**
 * Issue a key. Validation, billing preflight, the active-key cap and the rate
 * limits run before any write; a failure after creation compensates by
 * revoking the new key.
 */
export async function mintWorkspaceKey(store: KeyStore, input: MintKeyInput): Promise<KeyReveal> {
  const now = Date.now();
  await enforceMintLimits(store.app, input);
  const name = validateName(input.name);
  const expiresAt = validateExpiry(input.kind, input.expiresAt, now);
  await assertBillingEnabled(store.keys, input.workspaceId);
  const active = await activeKeyCount(store.keys, input.workspaceId, now).catch(() => { throw unavailable(); });
  if (active >= MAX_ACTIVE_KEYS) throw keyLimit();

  const db = drizzle(store.keys);
  let created: { apiKey: WorkspaceApiKeyRow; rawKey: string };
  try {
    created = await createApiKey(db, {
      workspaceId: input.workspaceId,
      name,
      capabilities: [RETRIEVE_CAPABILITY],
      createdByUserId: input.actorUserId,
      keyPrefix: input.kind === 'temporary' ? `sk_temp_${expiresAt}` : 'sk_live',
    });
  } catch {
    throw unavailable();
  }

  try {
    // Post-insert count closes the race between two mints that both passed
    // the pre-check: the later row is revoked and the request answers key-limit.
    if (await activeKeyCount(store.keys, input.workspaceId, now) > MAX_ACTIVE_KEYS) throw keyLimit();
    if (expiresAt !== null) {
      await store.keys.prepare('UPDATE workspace_api_key SET expires_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?')
        .bind(expiresAt, now, created.apiKey.id, input.workspaceId).run();
    }
    await writeAudit(store.app, [auditStatement(store.app, { workspaceId: input.workspaceId, keyId: created.apiKey.id,
      actorUserId: input.actorUserId, action: 'mint', keyKind: input.kind, sourceIp: input.sourceIp, createdAt: now })],
    input.workspaceId, now);
  } catch (error) {
    await revokeApiKey(db, created.apiKey.id, input.workspaceId).catch(() => undefined);
    if (error instanceof KeyStoreError) throw error;
    throw unavailable();
  }
  return reveal(created, input.kind, expiresAt);
}

/**
 * Revoke a key, scoped by id and workspace. Unknown, foreign and already
 * revoked ids are indistinguishable. Allowed even when the workspace is
 * disabled, so a suspended customer can still clean up.
 */
export async function revokeWorkspaceKey(store: KeyStore, input: RevokeKeyInput): Promise<{ keyId: string }> {
  const now = Date.now();
  await enforceRevokeLimits(store.app, input.actorUserId);
  const keyId = validateKeyId(input.keyId);
  try {
    const row = await store.keys
      .prepare('SELECT display_prefix FROM workspace_api_key WHERE id = ? AND workspace_id = ?')
      .bind(keyId, input.workspaceId).first<{ display_prefix: string }>();
    if (!row) throw notFound();
    if (!await revokeApiKey(drizzle(store.keys), keyId, input.workspaceId)) throw notFound();
    await writeAudit(store.app, [auditStatement(store.app, { workspaceId: input.workspaceId, keyId,
      actorUserId: input.actorUserId, action: 'revoke', keyKind: auditKind(kindOf(row.display_prefix)),
      sourceIp: input.sourceIp, createdAt: now })], input.workspaceId, now);
    return { keyId };
  } catch (error) {
    if (error instanceof KeyStoreError) throw error;
    throw unavailable();
  }
}

/**
 * Rotate a server key with an overlap: mint a replacement with the same name,
 * then expire the old key after the chosen window (0 revokes at once). The
 * old key keeps working only because src/access.ts enforces expires_at.
 */
export async function rotateWorkspaceKey(store: KeyStore, input: RotateKeyInput): Promise<{ key: KeyReveal; oldKeyExpiresAt: number }> {
  const now = Date.now();
  await enforceMintLimits(store.app, input);
  const keyId = validateKeyId(input.keyId);
  const overlapHours = input.overlapHours ?? DEFAULT_ROTATE_OVERLAP_HOURS;
  if (!Number.isInteger(overlapHours) || overlapHours < 0 || overlapHours > MAX_ROTATE_OVERLAP_HOURS) {
    throw new KeyStoreError('invalid-expiry', 'The rotation overlap must be 0 to 72 hours.', 400);
  }

  const db = drizzle(store.keys);
  let previousExpiresAt: number | null = null;
  let created: { apiKey: WorkspaceApiKeyRow; rawKey: string };
  try {
    const row = await store.keys
      .prepare("SELECT name, display_prefix, expires_at FROM workspace_api_key WHERE id = ? AND workspace_id = ? AND status = 'active'")
      .bind(keyId, input.workspaceId).first<{ name: string; display_prefix: string; expires_at: number | null }>();
    if (!row) throw notFound();
    if (kindOf(row.display_prefix) !== 'server') {
      throw new KeyStoreError('invalid-key', 'Only server keys rotate with an overlap.', 400);
    }
    previousExpiresAt = row.expires_at;
    await assertBillingEnabled(store.keys, input.workspaceId);
    if (await activeKeyCount(store.keys, input.workspaceId, now) >= MAX_ACTIVE_KEYS) throw keyLimit();
    created = await createApiKey(db, {
      workspaceId: input.workspaceId,
      name: row.name,
      capabilities: [RETRIEVE_CAPABILITY],
      createdByUserId: input.actorUserId,
      keyPrefix: 'sk_live',
    });
  } catch (error) {
    if (error instanceof KeyStoreError) throw error;
    throw unavailable();
  }

  const oldKeyExpiresAt = now + overlapHours * 60 * 60 * 1000;
  try {
    if (await activeKeyCount(store.keys, input.workspaceId, now) > MAX_ACTIVE_KEYS) throw keyLimit();
    const updated = await store.keys
      .prepare("UPDATE workspace_api_key SET expires_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ? AND status = 'active'")
      .bind(oldKeyExpiresAt, now, keyId, input.workspaceId).run();
    if (updated.meta.changes !== 1) throw notFound();
    await writeAudit(store.app, [
      auditStatement(store.app, { workspaceId: input.workspaceId, keyId: created.apiKey.id,
        actorUserId: input.actorUserId, action: 'mint', keyKind: 'server', sourceIp: input.sourceIp, createdAt: now }),
      auditStatement(store.app, { workspaceId: input.workspaceId, keyId,
        actorUserId: input.actorUserId, action: 'rotate', keyKind: 'server', sourceIp: input.sourceIp, createdAt: now }),
    ], input.workspaceId, now);
  } catch (error) {
    await revokeApiKey(db, created.apiKey.id, input.workspaceId).catch(() => undefined);
    await store.keys.prepare('UPDATE workspace_api_key SET expires_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?')
      .bind(previousExpiresAt, now, keyId, input.workspaceId).run().catch(() => undefined);
    if (error instanceof KeyStoreError) throw error;
    throw unavailable();
  }
  return { key: reveal(created, 'server', null), oldKeyExpiresAt };
}
