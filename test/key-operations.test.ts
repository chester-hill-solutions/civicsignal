import { describe, expect, it, vi } from 'vitest';
import { authenticateRequest } from '../src/access';
import { prepareKeyRevocation, prepareWorkspaceKey } from '../src/key-operations';
import { testD1 } from './helpers/d1';

describe('reviewable CHS key operations', () => {
  it('rejects a modified expiry and stops accepting a temporary key at its deadline', async () => {
    const fixture = testD1();
    try {
      fixture.sqlite.exec("INSERT INTO workspace(id) VALUES('temporary'); INSERT INTO civic_workspace_billing(workspace_id,plan,fuse_limit) VALUES('temporary','free',12)");
      const expiry = Date.now() + 60_000;
      const key = prepareWorkspaceKey('temporary', 'Temporary key', expiry);
      fixture.sqlite.exec(key.sql);
      const authenticate = (raw: string) => authenticateRequest({ AUTH_DB: fixture.db }, new Request('https://example.test', {
        headers: { Authorization: `Bearer ${raw}` },
      }));
      expect((await authenticate(key.rawKey)).customer.fuseLimit).toBe(12);
      await expect(authenticate(key.rawKey.replace(String(expiry), String(expiry + 60_000))))
        .rejects.toMatchObject({ status: 401, code: 'KEY_INVALID' });
      vi.spyOn(Date, 'now').mockReturnValue(expiry);
      await expect(authenticate(key.rawKey)).rejects.toMatchObject({ status: 401, code: 'KEY_INVALID' });
      expect(() => prepareWorkspaceKey('temporary', 'Expired key', expiry)).toThrow('future date');
    } finally {
      vi.restoreAllMocks();
      fixture.close();
    }
  });

  it('issues and rotates keys without resetting the workspace or accepting revoked secrets', async () => {
    const fixture = testD1();
    try {
      fixture.sqlite.exec("INSERT INTO workspace(id) VALUES('kept'); INSERT INTO civic_workspace_billing(workspace_id,plan,fuse_limit,fuse_soft_warn,enabled) VALUES('kept','free',5,0,1)");
      const first = prepareWorkspaceKey('kept', 'First key');
      expect(first.sql).not.toContain(first.rawKey);
      fixture.sqlite.exec(first.sql);
      const authenticate = (raw: string) => authenticateRequest({ CIVIC_DB: fixture.db }, new Request('https://example.test', {
        headers: { Authorization: `Bearer ${raw}` },
      }));
      expect((await authenticate(first.rawKey)).customer.id).toBe('kept');
      const replacement = prepareWorkspaceKey('kept', 'Replacement');
      fixture.sqlite.exec(replacement.sql);
      expect((await authenticate(replacement.rawKey)).customer.fuseLimit).toBe(5);
      fixture.sqlite.exec(prepareKeyRevocation('another-workspace', first.id));
      expect((await authenticate(first.rawKey)).actor.keyId).toBe(first.id);
      fixture.sqlite.exec(prepareKeyRevocation('kept', first.id));
      await expect(authenticate(first.rawKey)).rejects.toMatchObject({ code: 'KEY_INVALID' });
      expect((await authenticate(replacement.rawKey)).customer.id).toBe('kept');
    } finally { fixture.close(); }
  });
});
