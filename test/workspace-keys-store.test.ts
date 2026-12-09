import { readFileSync } from 'node:fs';
import { createApiKey } from '@chester-hill-solutions/auth-d1';
import { workspaces } from '@chester-hill-solutions/auth-d1/schema';
import { drizzle } from 'drizzle-orm/d1';
import { describe, expect, it, vi } from 'vitest';
import { authenticateRequest, RETRIEVE_CAPABILITY } from '../src/access';
import { prepareKeyRevocation, prepareWorkspaceKey } from '../src/key-operations';
import { rateLimitKey } from '../src/web/auth.server';
import {
  AUDIT_RETENTION_MS, KeyStoreError, listWorkspaceKeys, MAX_ACTIVE_KEYS, mintWorkspaceKey,
  revokeWorkspaceKey, rotateWorkspaceKey, type MintKeyInput,
} from '../services/home/app/workspace-keys.server';
import { testD1 } from './helpers/d1';

// Home's auth migrations own these tables; the key store only consumes them.
const AUDIT_DDL = readFileSync('services/home/auth-migrations/0015_workspace_key_audit.sql', 'utf8');
const RATE_LIMIT_DDL = `CREATE TABLE IF NOT EXISTS auth_rate_limit (
  bucket TEXT NOT NULL,
  key TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, key, window_start)
);`;

function fixture() {
  const keys = testD1();
  const app = testD1({ schema: `${AUDIT_DDL}\n${RATE_LIMIT_DDL}` });
  keys.sqlite.exec(`
    INSERT INTO workspace(id, name) VALUES ('ws-a', 'Alpha'), ('ws-b', 'Beta'), ('ws-disabled', 'Suspended');
    INSERT INTO civic_workspace_billing(workspace_id, plan, fuse_limit, fuse_soft_warn, enabled) VALUES
      ('ws-a', 'free', 10, 0, 1), ('ws-b', 'free', 10, 0, 1), ('ws-disabled', 'free', 10, 0, 0);
  `);
  return { ...keys, app, store: { keys: keys.db, app: app.db },
    close: () => { keys.close(); app.close(); } };
}

type Fixture = ReturnType<typeof fixture>;

const mint = (f: Fixture, overrides: Partial<MintKeyInput> = {}) => mintWorkspaceKey(f.store, {
  workspaceId: 'ws-a', actorUserId: 'u-owner', sourceIp: '203.0.113.7', name: 'Key', kind: 'server',
  ...overrides,
});

const authenticate = (f: Fixture, rawKey: string) => authenticateRequest({ AUTH_DB: f.db },
  new Request('https://example.test/api/statutes', { headers: { Authorization: `Bearer ${rawKey}` } }));

describe('workspace key store', () => {
  it('stores a 64-hex hash, never the raw key, and lists without key material', async () => {
    const f = fixture();
    try {
      const reveal = await mint(f, { name: '  Production  ' });
      expect(reveal.rawKey).toMatch(/^sk_live_/u);
      expect(reveal.name).toBe('Production');
      expect(reveal.capabilities).toEqual([RETRIEVE_CAPABILITY]);
      expect(reveal.expiresAt).toBeNull();

      const row = f.sqlite.prepare('SELECT * FROM workspace_api_key').get() as Record<string, unknown>;
      expect(row.key_hash).toMatch(/^[0-9a-f]{64}$/u);
      expect(JSON.stringify(row)).not.toContain(reveal.rawKey);
      expect(row.capabilities).toBe(JSON.stringify([RETRIEVE_CAPABILITY]));

      const listed = await listWorkspaceKeys(f.store, 'ws-a');
      expect(listed).toHaveLength(1);
      expect(listed[0]).toMatchObject({
        id: reveal.id, name: 'Production', kind: 'server', status: 'active', expiresAt: null,
        capabilities: [RETRIEVE_CAPABILITY],
      });
      const payload = JSON.stringify(listed);
      expect(payload).not.toContain('keyHash');
      expect(payload).not.toContain(reveal.rawKey);
      expect(payload).not.toContain(row.key_hash as string);
    } finally { f.close(); }
  });

  it('authenticates a minted key and revocation stops it immediately', async () => {
    const f = fixture();
    try {
      const reveal = await mint(f);
      const identity = await authenticate(f, reveal.rawKey);
      expect(identity.customer.id).toBe('ws-a');
      expect(identity.actor.capabilities.has(RETRIEVE_CAPABILITY)).toBe(true);

      await expect(revokeWorkspaceKey(f.store, {
        workspaceId: 'ws-a', actorUserId: 'u-owner', sourceIp: null, keyId: reveal.id,
      })).resolves.toEqual({ keyId: reveal.id });

      await expect(authenticate(f, reveal.rawKey)).rejects.toMatchObject({ status: 401, code: 'KEY_INVALID' });
      expect((await listWorkspaceKeys(f.store, 'ws-a'))[0]?.status).toBe('revoked');
    } finally { f.close(); }
  });

  it('revokes only inside the key workspace: a foreign id is not-found and the key still works', async () => {
    const f = fixture();
    try {
      const reveal = await mint(f, { workspaceId: 'ws-a' });
      await expect(revokeWorkspaceKey(f.store, {
        workspaceId: 'ws-b', actorUserId: 'u-other', sourceIp: null, keyId: reveal.id,
      })).rejects.toMatchObject({ code: 'not-found', status: 404 });
      expect((await authenticate(f, reveal.rawKey)).customer.id).toBe('ws-a');
      expect(f.app.sqlite.prepare("SELECT count(*) AS n FROM workspace_key_audit WHERE key_id = ? AND action = 'revoke'")
        .get(reveal.id)).toEqual({ n: 0 });
    } finally { f.close(); }
  });

  it('keeps a rotated key valid until the overlap ends and then rejects it', async () => {
    const f = fixture();
    try {
      const old = await mint(f, { name: 'Rotating' });
      const { key: replacement, oldKeyExpiresAt } = await rotateWorkspaceKey(f.store, {
        workspaceId: 'ws-a', actorUserId: 'u-owner', sourceIp: null, keyId: old.id, overlapHours: 24,
      });
      expect(replacement.name).toBe('Rotating');
      expect((await authenticate(f, old.rawKey)).actor.keyId).toBe(old.id);
      expect((await authenticate(f, replacement.rawKey)).customer.id).toBe('ws-a');
      expect(f.sqlite.prepare('SELECT expires_at, status FROM workspace_api_key WHERE id = ?').get(old.id))
        .toEqual({ expires_at: oldKeyExpiresAt, status: 'active' });

      const spy = vi.spyOn(Date, 'now').mockReturnValue(oldKeyExpiresAt - 1);
      expect((await authenticate(f, old.rawKey)).actor.keyId).toBe(old.id);
      spy.mockReturnValue(oldKeyExpiresAt);
      await expect(authenticate(f, old.rawKey)).rejects.toMatchObject({ status: 401, code: 'KEY_INVALID' });
      expect((await authenticate(f, replacement.rawKey)).customer.id).toBe('ws-a');
      const listed = await listWorkspaceKeys(f.store, 'ws-a');
      expect(listed.find(key => key.id === old.id)?.status).toBe('expired');
      expect(listed.find(key => key.id === replacement.id)?.status).toBe('active');
    } finally { vi.restoreAllMocks(); f.close(); }
  });

  it('rotates only server keys and validates the overlap window', async () => {
    const f = fixture();
    try {
      const server = await mint(f);
      const temporary = await mint(f, { kind: 'temporary', expiresAt: Date.now() + 2 * 60 * 60 * 1000 });
      await expect(rotateWorkspaceKey(f.store, {
        workspaceId: 'ws-a', actorUserId: 'u-owner', sourceIp: null, keyId: temporary.id, overlapHours: 1,
      })).rejects.toMatchObject({ code: 'invalid-key' });
      await expect(rotateWorkspaceKey(f.store, {
        workspaceId: 'ws-a', actorUserId: 'u-owner', sourceIp: null, keyId: server.id, overlapHours: 73,
      })).rejects.toMatchObject({ code: 'invalid-expiry' });
      await expect(rotateWorkspaceKey(f.store, {
        workspaceId: 'ws-a', actorUserId: 'u-owner', sourceIp: null, keyId: 'wak_missing', overlapHours: 1,
      })).rejects.toMatchObject({ code: 'not-found' });
    } finally { f.close(); }
  });

  it('bounds temporary key expiry and records it on the row', async () => {
    const f = fixture();
    try {
      const now = Date.now();
      const expiresAt = now + 2 * 60 * 60 * 1000;
      const reveal = await mint(f, { kind: 'temporary', expiresAt });
      expect(reveal.rawKey).toMatch(/^sk_temp_\d{13}_/u);
      expect(reveal.expiresAt).toBe(expiresAt);
      expect(f.sqlite.prepare('SELECT expires_at FROM workspace_api_key WHERE id = ?').get(reveal.id))
        .toEqual({ expires_at: expiresAt });
      expect((await authenticate(f, reveal.rawKey)).customer.id).toBe('ws-a');
      expect((await listWorkspaceKeys(f.store, 'ws-a'))[0]?.kind).toBe('temporary');

      await expect(mint(f, { kind: 'temporary', expiresAt: now + 30 * 60 * 1000 }))
        .rejects.toMatchObject({ code: 'invalid-expiry' });
      await expect(mint(f, { kind: 'temporary', expiresAt: now + 31 * 24 * 60 * 60 * 1000 }))
        .rejects.toMatchObject({ code: 'invalid-expiry' });
      await expect(mint(f, { kind: 'temporary', expiresAt: now + 90 * 60 * 1000 + 0.5 }))
        .rejects.toMatchObject({ code: 'invalid-expiry' });
      await expect(mint(f, { kind: 'server', expiresAt }))
        .rejects.toMatchObject({ code: 'invalid-expiry' });
    } finally { f.close(); }
  });

  it('rejects an eleventh active key without leaving an extra active row', async () => {
    const f = fixture();
    try {
      const db = drizzle(f.db);
      for (let index = 0; index < MAX_ACTIVE_KEYS; index++) {
        await createApiKey(db, { workspaceId: 'ws-a', name: `Seeded ${index}`, capabilities: [RETRIEVE_CAPABILITY], keyPrefix: 'sk_live' });
      }
      await expect(mint(f)).rejects.toMatchObject({ code: 'key-limit', status: 409 });
      expect(f.sqlite.prepare("SELECT count(*) AS n FROM workspace_api_key WHERE workspace_id = 'ws-a' AND status = 'active'").get())
        .toEqual({ n: MAX_ACTIVE_KEYS });
    } finally { f.close(); }
  });

  it('limits minting to five per actor per hour and counts rejected attempts', async () => {
    const f = fixture();
    try {
      for (let index = 0; index < 4; index++) await mint(f, { name: `Key ${index}` });
      await expect(mint(f, { name: '   ' })).rejects.toMatchObject({ code: 'invalid-name' });
      const limited = await mint(f, { name: 'Key 5' }).catch((error: unknown) => error);
      expect(limited).toBeInstanceOf(KeyStoreError);
      expect(limited).toMatchObject({ code: 'limited', status: 429 });
      expect((limited as KeyStoreError).retryAfterSeconds).toBeGreaterThan(0);
    } finally { f.close(); }
  });

  it('enforces the daily workspace mint cap and the revoke cap', async () => {
    const f = fixture();
    try {
      const hour = 60 * 60 * 1000;
      const hourStart = Math.floor(Date.now() / hour) * hour;
      const dayStart = Math.floor(Date.now() / (24 * hour)) * (24 * hour);
      f.app.sqlite.prepare('INSERT INTO auth_rate_limit (bucket, key, window_start, count) VALUES (?, ?, ?, ?)')
        .run('workspace-key-mint-workspace', await rateLimitKey('key-mint-workspace', 'ws-a'), dayStart, 10);
      await expect(mint(f)).rejects.toMatchObject({ code: 'limited', status: 429 });

      f.app.sqlite.prepare('INSERT INTO auth_rate_limit (bucket, key, window_start, count) VALUES (?, ?, ?, ?)')
        .run('workspace-key-revoke-actor', await rateLimitKey('key-revoke-actor', 'u-owner'), hourStart, 30);
      await expect(revokeWorkspaceKey(f.store, {
        workspaceId: 'ws-a', actorUserId: 'u-owner', sourceIp: null, keyId: 'wak_missing',
      })).rejects.toMatchObject({ code: 'limited', status: 429 });
    } finally { f.close(); }
  });

  it('refuses to mint into a disabled or unbilled workspace but still allows revoke', async () => {
    const f = fixture();
    try {
      await expect(mint(f, { workspaceId: 'ws-disabled' })).rejects.toMatchObject({ code: 'workspace-disabled', status: 403 });
      await expect(mint(f, { workspaceId: 'ws-unbilled' })).rejects.toMatchObject({ code: 'workspace-disabled' });

      const seeded = await createApiKey(drizzle(f.db), {
        workspaceId: 'ws-disabled', name: 'Cleanup', capabilities: [RETRIEVE_CAPABILITY], keyPrefix: 'sk_live',
      });
      await expect(revokeWorkspaceKey(f.store, {
        workspaceId: 'ws-disabled', actorUserId: 'u-owner', sourceIp: null, keyId: seeded.apiKey.id,
      })).resolves.toEqual({ keyId: seeded.apiKey.id });
      expect(f.sqlite.prepare('SELECT status FROM workspace_api_key WHERE id = ?').get(seeded.apiKey.id))
        .toEqual({ status: 'revoked' });
    } finally { f.close(); }
  });

  it('audits each successful mutation with the actor and key id but no key material', async () => {
    const f = fixture();
    try {
      const first = await mint(f, { name: 'First' });
      const rotated = await rotateWorkspaceKey(f.store, {
        workspaceId: 'ws-a', actorUserId: 'u-owner', sourceIp: '203.0.113.7', keyId: first.id, overlapHours: 1,
      });
      await revokeWorkspaceKey(f.store, {
        workspaceId: 'ws-a', actorUserId: 'u-owner', sourceIp: '203.0.113.7', keyId: rotated.key.id,
      });
      // The audit lives in Home's app auth store, never beside the sealed keys.
      expect(f.sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'workspace_key_audit'").get()).toBeUndefined();
      const rows = f.app.sqlite.prepare(`SELECT workspace_id, key_id, actor_user_id, action, key_kind, source_ip
        FROM workspace_key_audit ORDER BY created_at, rowid`).all();
      expect(rows).toEqual([
        { workspace_id: 'ws-a', key_id: first.id, actor_user_id: 'u-owner', action: 'mint', key_kind: 'server', source_ip: '203.0.113.7' },
        { workspace_id: 'ws-a', key_id: rotated.key.id, actor_user_id: 'u-owner', action: 'mint', key_kind: 'server', source_ip: '203.0.113.7' },
        { workspace_id: 'ws-a', key_id: first.id, actor_user_id: 'u-owner', action: 'rotate', key_kind: 'server', source_ip: '203.0.113.7' },
        { workspace_id: 'ws-a', key_id: rotated.key.id, actor_user_id: 'u-owner', action: 'revoke', key_kind: 'server', source_ip: '203.0.113.7' },
      ]);
      const dump = JSON.stringify(f.app.sqlite.prepare('SELECT * FROM workspace_key_audit').all());
      expect(dump).not.toContain(first.rawKey);
      expect(dump).not.toContain(rotated.key.rawKey);
    } finally { f.close(); }
  });

  it('prunes audit rows past the retention window on the next write', async () => {
    const f = fixture();
    try {
      const stale = Date.now() - AUDIT_RETENTION_MS - 1;
      f.app.sqlite.prepare(`INSERT INTO workspace_key_audit
        (id, workspace_id, key_id, actor_user_id, action, key_kind, source_ip, created_at)
        VALUES ('old', 'ws-a', 'wak_old', 'u-owner', 'mint', 'server', NULL, ?)`).run(stale);
      await mint(f);
      expect(f.app.sqlite.prepare("SELECT count(*) AS n FROM workspace_key_audit WHERE id = 'old'").get()).toEqual({ n: 0 });
      expect(f.app.sqlite.prepare("SELECT count(*) AS n FROM workspace_key_audit WHERE action = 'mint' AND id != 'old'").get())
        .toEqual({ n: 1 });
    } finally { f.close(); }
  });

  it('coexists with the operator SQL from key-operations', async () => {
    const f = fixture();
    try {
      const operator = prepareWorkspaceKey('ws-a', 'Operator key');
      f.sqlite.exec(operator.sql);
      const selfServe = await mint(f, { name: 'Self-serve key' });
      expect((await authenticate(f, operator.rawKey)).customer.id).toBe('ws-a');
      expect((await authenticate(f, selfServe.rawKey)).customer.id).toBe('ws-a');
      f.sqlite.exec(prepareKeyRevocation('ws-a', operator.id));
      await expect(authenticate(f, operator.rawKey)).rejects.toMatchObject({ code: 'KEY_INVALID' });
      expect((await authenticate(f, selfServe.rawKey)).customer.id).toBe('ws-a');
    } finally { f.close(); }
  });

  it('logs nothing while minting and revoking', async () => {
    const f = fixture();
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const)
      .map(method => vi.spyOn(console, method).mockImplementation(() => undefined));
    try {
      const reveal = await mint(f);
      await revokeWorkspaceKey(f.store, {
        workspaceId: 'ws-a', actorUserId: 'u-owner', sourceIp: null, keyId: reveal.id,
      });
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally { spies.forEach(spy => spy.mockRestore()); f.close(); }
  });
});
