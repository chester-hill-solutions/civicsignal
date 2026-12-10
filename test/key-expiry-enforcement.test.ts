import { createApiKey, revokeApiKey, verifyApiKey } from '@chester-hill-solutions/auth-d1';
import { workspaces } from '@chester-hill-solutions/auth-d1/schema';
import { drizzle } from 'drizzle-orm/d1';
import { describe, expect, it } from 'vitest';
import { authenticateRequest, RETRIEVE_CAPABILITY, workspaceBilling } from '../src/access';
import { testD1 } from './helpers/d1';

async function fixture(workspaceId = 'ws-exp') {
  const local = testD1();
  const db = drizzle(local.db);
  await db.insert(workspaces).values({ id: workspaceId });
  await db.insert(workspaceBilling).values({
    workspaceId, plan: 'free', fuseLimit: 5, fuseSoftWarn: false, enabled: true,
  });
  const key = await createApiKey(db, {
    workspaceId, name: 'Expiring', capabilities: [RETRIEVE_CAPABILITY], keyPrefix: 'sk_live',
  });
  const authenticate = (rawKey: string) => authenticateRequest({ AUTH_DB: local.db },
    new Request('https://example.test/api/statutes', { headers: { Authorization: `Bearer ${rawKey}` } }));
  return { ...local, db, key, authenticate };
}

describe('stored key expiry enforcement', () => {
  it('rejects an expired key even though its hash verifies', async () => {
    const f = await fixture();
    try {
      f.sqlite.prepare('UPDATE workspace_api_key SET expires_at = ? WHERE id = ?')
        .run(Date.now() - 1, f.key.apiKey.id);
      // The CHS verifier still resolves the active row by hash...
      expect(await verifyApiKey(f.db, f.key.rawKey)).toMatchObject({ keyId: f.key.apiKey.id });
      // ...but the joined key/billing read enforces the recorded expiry.
      await expect(f.authenticate(f.key.rawKey)).rejects.toMatchObject({ status: 401, code: 'KEY_INVALID' });
    } finally { f.close(); }
  });

  it('answers an expired key exactly like a revoked one', async () => {
    const f = await fixture();
    try {
      const other = await createApiKey(f.db, {
        workspaceId: 'ws-exp', name: 'Revoked', capabilities: [RETRIEVE_CAPABILITY], keyPrefix: 'sk_live',
      });
      await revokeApiKey(f.db, other.apiKey.id, 'ws-exp');
      f.sqlite.prepare('UPDATE workspace_api_key SET expires_at = ? WHERE id = ?')
        .run(Date.now() - 1, f.key.apiKey.id);
      const revoked = await f.authenticate(other.rawKey).catch((error: unknown) => error);
      const expired = await f.authenticate(f.key.rawKey).catch((error: unknown) => error);
      expect(expired).toMatchObject({ status: 401, code: 'KEY_INVALID' });
      expect(expired).toMatchObject({ status: (revoked as { status: number }).status, code: (revoked as { code: string }).code });
      expect((expired as Error).message).toBe((revoked as Error).message);
    } finally { f.close(); }
  });

  it('keeps a key with a future or absent expiry usable', async () => {
    const f = await fixture();
    try {
      expect((await f.authenticate(f.key.rawKey)).customer.id).toBe('ws-exp');
      f.sqlite.prepare('UPDATE workspace_api_key SET expires_at = ? WHERE id = ?')
        .run(Date.now() + 60_000, f.key.apiKey.id);
      expect((await f.authenticate(f.key.rawKey)).customer.id).toBe('ws-exp');
    } finally { f.close(); }
  });

  it('enforces a stored expiry on a temporary prefix whose timestamp is still future', async () => {
    const f = await fixture();
    try {
      const future = Date.now() + 60 * 60 * 1000;
      const temporary = await createApiKey(f.db, {
        workspaceId: 'ws-exp', name: 'Temp', capabilities: [RETRIEVE_CAPABILITY], keyPrefix: `sk_temp_${future}`,
      });
      // The prefix check would accept it; the stored row expiry must reject it.
      f.sqlite.prepare('UPDATE workspace_api_key SET expires_at = ? WHERE id = ?')
        .run(Date.now() - 1, temporary.apiKey.id);
      await expect(f.authenticate(temporary.rawKey)).rejects.toMatchObject({ status: 401, code: 'KEY_INVALID' });
    } finally { f.close(); }
  });

  it('preserves workspace-disabled semantics for a missing or disabled billing profile', async () => {
    const f = await fixture();
    try {
      f.sqlite.prepare('UPDATE civic_workspace_billing SET enabled = 0 WHERE workspace_id = ?').run('ws-exp');
      await expect(f.authenticate(f.key.rawKey)).rejects.toMatchObject({ status: 403, code: 'WORKSPACE_DISABLED' });
      f.sqlite.prepare('DELETE FROM civic_workspace_billing WHERE workspace_id = ?').run('ws-exp');
      await expect(f.authenticate(f.key.rawKey)).rejects.toMatchObject({ status: 403, code: 'WORKSPACE_DISABLED' });
    } finally { f.close(); }
  });
});
