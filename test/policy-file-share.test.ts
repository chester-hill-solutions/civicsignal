import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyHomeAuthMigrations } from './helpers/home-migrations';
import { createPolicyFileShares } from '../src/web/policy-file-share.server';
import { policyFileSharePath } from '../src/web/policy-file-share';
import { loadPolicyFileShareView } from '../services/home/app/policy-file-share-view.server';
import type { AppEnv } from '../services/home/app/env.server';

const routeMocks = vi.hoisted(() => ({
  workspaceApiRequestResolved: vi.fn(),
  readPolicyFileFeed: vi.fn(async (_database: unknown, _actor: unknown, options?: {
    committeeRequest?: (path: string, query: Record<string, string | number>) => Promise<Response>;
  }) => {
    if (options?.committeeRequest) await options.committeeRequest('/api/workspace/feed', {});
    return { rows: [], coverage: [], dismissals: [], checkedAt: null };
  }),
}));

vi.mock('../services/home/app/workspace-api.server', () => ({ workspaceApiRequestResolved: routeMocks.workspaceApiRequestResolved }));
vi.mock('../src/web/policy-file-feed.server', () => ({ readPolicyFileFeed: routeMocks.readPolicyFileFeed }));

const owner = { workspaceId: 'shares', userId: 'owner', fileId: 'file' };
const writer = { ...owner, userId: 'writer' };
const viewer = { ...owner, userId: 'viewer' };
const outsider = { workspaceId: 'shares', userId: 'outsider' };
const other = { workspaceId: 'other', userId: 'owner', fileId: 'foreign' };
const day = 24 * 60 * 60 * 1000;
const started = Date.parse('2026-12-05T18:00:00Z');

async function loadShare(database: D1Database, token: string, env: AppEnv) {
  return loadPolicyFileShareView({ database, env, token, userId: 'viewer', language: 'en' });
}

function prepareRouteMocks() {
  const apiFetch = vi.fn(async () => new Response(null, { status: 503 }));
  routeMocks.workspaceApiRequestResolved.mockReset().mockReturnValue(apiFetch);
  routeMocks.readPolicyFileFeed.mockClear();
  return apiFetch;
}

function failAfterShareLookup(database: D1Database): D1Database {
  let prepares = 0;
  return new Proxy(database, {
    get(target, property) {
      if (property === 'prepare') return (sql: string) => {
        prepares += 1;
        if (prepares > 1) throw new Error('simulated D1 auth outage');
        return target.prepare(sql);
      };
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

describe('member share path', () => {
  it('is a workspace-scoped pointer, never a public link', () => {
    expect(policyFileSharePath('abc-DEF_123')).toBe('/workspaces/share/abc-DEF_123');
  });
});

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('member-only policy file shares in D1', () => {
  let worker: Miniflare;
  let db: D1Database;
  let shares: ReturnType<typeof createPolicyFileShares>;

  beforeAll(async () => {
    const name = 'policy-file-share-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    db = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(db);
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES ('shares','Shares'),('other','Other')"),
      db.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner','owner@example.test',1),('writer','Writer','writer@example.test',1),
        ('viewer','Viewer','viewer@example.test',1),('outsider','Outsider','outsider@example.test',1)`),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('owner-shares','shares','owner','owner'),('writer-shares','shares','writer','member'),
        ('viewer-shares','shares','viewer','viewer'),('owner-other','other','owner','owner')`),
      db.prepare("INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES ('shares','file','Cosmetics','owner'),('other','foreign','Other','owner')"),
      db.prepare(`INSERT INTO policy_file_note(workspace_id,file_id,id,author_id,body)
        VALUES ('shares','file','private-note','owner','private note payload')`),
      db.prepare(`INSERT INTO policy_file_evidence(workspace_id,file_id,corpus_id,source_id,language,act,section,citation,source_url,attribution,excerpt,observed_at,saved_by)
        VALUES ('shares','file','statutes-canada','private-source','en','Private Act','s. 1','Private citation',
          'https://laws.example.test/1','CivicSignal','private evidence payload','2026-12-01','owner')`),
    ]);
    shares = createPolicyFileShares(db, { now: () => started });
  });
  afterAll(async () => { await worker?.dispose(); });

  it('creates a hashed, expiring share that only entitled members can open, and audits the view', async () => {
    const created = await shares.create(owner, { durationDays: 7 });
    expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(created.expiresAt).toBe(started + 7 * day);
    expect(created.status).toBe('active');
    const stored = await db.prepare('SELECT token_hash AS hash FROM policy_file_share WHERE id = ?')
      .bind(created.id).first<{ hash: string }>();
    expect(stored?.hash).toHaveLength(64);
    expect(stored?.hash).not.toBe(created.token);

    // The token alone grants nothing: a signed-in non-member gets not-found.
    await expect(shares.resolveMetadata(created.token, 'outsider')).resolves.toEqual({ state: 'not-entitled' });
    await expect(shares.resolveMetadata('x'.repeat(43), 'viewer')).resolves.toEqual({ state: 'invalid' });
    await expect(shares.resolveMetadata('not-a-token', 'viewer')).resolves.toEqual({ state: 'invalid' });

    const metadata = await shares.resolveMetadata(created.token, 'viewer');
    expect(metadata.state).toBe('ok');
    if (metadata.state !== 'ok') throw new Error('share metadata should resolve');
    expect(metadata).not.toHaveProperty('record');
    const opened = await shares.readContent(metadata, 'viewer');
    expect(opened.state).toBe('ok');
    if (opened.state !== 'ok') throw new Error('share should open');
    expect(opened.record.file).toEqual({ id: 'file', title: 'Cosmetics' });
    expect(opened.share.expiresAt).toBe(created.expiresAt);
    const listed = await shares.list(writer);
    expect(listed).toEqual([expect.objectContaining({
      id: created.id, status: 'active', accessCount: 1, createdBy: 'Owner', canRevoke: false,
    })]);
    expect((await shares.list(owner))[0]).toMatchObject({ canRevoke: true });
  });

  it.each(['workspace.policy_files', 'workspace.policy_view'] as const)(
    'returns no preview payload or adapter calls when %s is disabled', async feature => {
      const created = await shares.create(owner, { durationDays: 30 });
      const apiFetch = prepareRouteMocks();

      const result = await loadShare(db, created.token, {
        APP_AUTH_DB: db,
        WORKSPACE_GATE_OVERRIDES: JSON.stringify({ workspaces: { shares: { features: { [feature]: false } } } }),
      } as AppEnv);

      expect(result).toEqual({ view: 'feature-disabled' });
      expect(routeMocks.readPolicyFileFeed).not.toHaveBeenCalled();
      expect(routeMocks.workspaceApiRequestResolved).not.toHaveBeenCalled();
      expect(apiFetch).not.toHaveBeenCalled();
      const access = await db.prepare('SELECT count(*) AS count FROM policy_file_share_access WHERE share_id = ?')
        .bind(created.id).first<{ count: number }>();
      expect(access?.count).toBe(0);
    },
  );

  it('keeps authorized share content while disabling feed adapter requests', async () => {
    const created = await shares.create(owner, { durationDays: 30 });
    const apiFetch = prepareRouteMocks();

    const result = await loadShare(db, created.token, {
      APP_AUTH_DB: db,
      WORKSPACE_GATE_OVERRIDES: JSON.stringify({
        workspaces: { shares: { features: { 'workspace.file_feed': false } } },
      }),
    } as AppEnv);

    expect(result.view).toBe('ok');
    if (result.view !== 'ok') throw new Error('member preview should remain available');
    expect(result.file).toEqual({ id: 'file', title: 'Cosmetics' });
    expect(result.notes).toEqual([expect.objectContaining({ body: 'private note payload' })]);
    expect(result.evidence).toEqual([expect.objectContaining({ excerpt: 'private evidence payload' })]);
    expect(routeMocks.readPolicyFileFeed).toHaveBeenCalledOnce();
    expect(routeMocks.readPolicyFileFeed.mock.calls[0]?.[2]?.committeeRequest).toBeUndefined();
    expect(routeMocks.workspaceApiRequestResolved).not.toHaveBeenCalled();
    expect(apiFetch).not.toHaveBeenCalled();
    const access = await db.prepare('SELECT count(*) AS count FROM policy_file_share_access WHERE share_id = ?')
      .bind(created.id).first<{ count: number }>();
    expect(access?.count).toBe(1);
  });

  it('serves an authorized member preview and writes one share-access row', async () => {
    const created = await shares.create(owner, { durationDays: 30 });
    const apiFetch = prepareRouteMocks();

    const result = await loadShare(db, created.token, { APP_AUTH_DB: db } as AppEnv);

    expect(result.view).toBe('ok');
    if (result.view !== 'ok') throw new Error('member preview should load');
    expect(result.file).toEqual({ id: 'file', title: 'Cosmetics' });
    expect(result.notes).toEqual([expect.objectContaining({ body: 'private note payload' })]);
    expect(result.evidence).toEqual([expect.objectContaining({ excerpt: 'private evidence payload' })]);
    expect(routeMocks.workspaceApiRequestResolved).toHaveBeenCalledOnce();
    expect(apiFetch).toHaveBeenCalledOnce();
    const access = await db.prepare('SELECT count(*) AS count FROM policy_file_share_access WHERE share_id = ?')
      .bind(created.id).first<{ count: number }>();
    expect(access?.count).toBe(1);
  });

  it('rechecks revocation and exact-file membership when content is fetched', async () => {
    const revoked = await shares.create(owner, { durationDays: 30 });
    const revokedMetadata = await shares.resolveMetadata(revoked.token, 'viewer');
    if (revokedMetadata.state !== 'ok') throw new Error('share metadata should resolve');
    await shares.revoke({ ...owner, shareId: revoked.id });
    await expect(shares.readContent(revokedMetadata, 'viewer')).resolves.toEqual({ state: 'revoked' });

    const membership = await shares.create(owner, { durationDays: 30 });
    const membershipMetadata = await shares.resolveMetadata(membership.token, 'viewer');
    if (membershipMetadata.state !== 'ok') throw new Error('share metadata should resolve');
    await db.prepare('DELETE FROM workspace_member WHERE workspace_id = ? AND user_id = ?')
      .bind('shares', 'viewer').run();
    try {
      await expect(shares.readContent(membershipMetadata, 'viewer')).resolves.toEqual({ state: 'not-entitled' });
      const access = await db.prepare('SELECT count(*) AS count FROM policy_file_share_access WHERE share_id = ?')
        .bind(membership.id).first<{ count: number }>();
      expect(access?.count).toBe(0);
    } finally {
      await db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id)
        VALUES ('viewer-shares','shares','viewer','viewer')`).run();
    }
  });

  it('returns unavailable without content when the share-access audit insert fails', async () => {
    const created = await shares.create(owner, { durationDays: 30 });
    const apiFetch = prepareRouteMocks();
    await db.prepare(`CREATE TRIGGER fail_policy_file_share_access BEFORE INSERT ON policy_file_share_access
      BEGIN SELECT RAISE(FAIL, 'audit insert unavailable'); END;`).run();

    try {
      const result = await loadShare(db, created.token, { APP_AUTH_DB: db } as AppEnv);

      expect(result).toEqual({ view: 'unavailable' });
      expect(routeMocks.readPolicyFileFeed).not.toHaveBeenCalled();
      expect(routeMocks.workspaceApiRequestResolved).not.toHaveBeenCalled();
      expect(apiFetch).not.toHaveBeenCalled();
      const access = await db.prepare('SELECT count(*) AS count FROM policy_file_share_access WHERE share_id = ?')
        .bind(created.id).first<{ count: number }>();
      expect(access?.count).toBe(0);
    } finally {
      await db.prepare('DROP TRIGGER fail_policy_file_share_access').run();
    }
  });

  it('returns unavailable without content when exact-file membership resolution is unavailable', async () => {
    const created = await shares.create(owner, { durationDays: 30 });
    const membershipFault = failAfterShareLookup(db);
    await expect(createPolicyFileShares(membershipFault).resolveMetadata(created.token, 'viewer'))
      .rejects.toMatchObject({ name: 'WorkspaceAccessError', code: 'unavailable' });

    const faultedDatabase = failAfterShareLookup(db);
    const apiFetch = prepareRouteMocks();

    const result = await loadShare(faultedDatabase, created.token, { APP_AUTH_DB: faultedDatabase } as AppEnv);

    expect(result).toEqual({ view: 'unavailable' });
    expect(routeMocks.readPolicyFileFeed).not.toHaveBeenCalled();
    expect(routeMocks.workspaceApiRequestResolved).not.toHaveBeenCalled();
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('lets writers create but not viewers or outsiders, and validates the duration', async () => {
    await expect(shares.create(viewer, { durationDays: 7 })).rejects.toMatchObject({ status: 403 });
    await expect(shares.create({ ...outsider, fileId: 'file' }, { durationDays: 7 })).rejects.toMatchObject({ status: 404 });
    await expect(shares.create(owner, { durationDays: 14 })).rejects.toMatchObject({ status: 400 });
    await expect(shares.create({ ...other }, { durationDays: 30 })).resolves.toMatchObject({ status: 'active' });
    await expect(shares.list({ ...outsider, fileId: 'file' })).rejects.toMatchObject({ status: 404 });
  });

  it('expires on its visible date and creator-or-owner revoke closes it immediately', async () => {
    const mine = await shares.create(writer, { durationDays: 30 });
    // A writer who did not create the share cannot revoke it.
    await expect(shares.revoke({ ...writer, shareId: mine.id })).resolves.toBe(true); // the creator revokes their own share
    await expect(shares.resolveMetadata(mine.token, 'viewer')).resolves.toEqual({ state: 'revoked' });

    const owners = await shares.create(owner, { durationDays: 7 });
    // writer is not the creator and not owner/admin: still active
    expect((await shares.list(owner)).find(share => share.id === owners.id))
      .toMatchObject({ status: 'active', canRevoke: true });
    expect((await shares.list(writer)).find(share => share.id === owners.id))
      .toMatchObject({ canRevoke: false });
    await expect(shares.revoke({ ...writer, shareId: owners.id })).rejects.toMatchObject({ status: 404 });
    await expect(shares.revoke({ ...owner, shareId: owners.id })).resolves.toBe(true);
    expect((await shares.list(owner)).find(share => share.id === owners.id))
      .toMatchObject({ status: 'revoked' });
    await expect(shares.resolveMetadata(owners.token, 'owner')).resolves.toEqual({ state: 'revoked' });

    const expiring = await shares.create(owner, { durationDays: 7 });
    const later = createPolicyFileShares(db, { now: () => started + 7 * day });
    await expect(later.resolveMetadata(expiring.token, 'viewer')).resolves.toMatchObject({ state: 'expired', expiresAt: expiring.expiresAt });
    const before = createPolicyFileShares(db, { now: () => started + 7 * day - 1000 });
    const beforeMetadata = await before.resolveMetadata(expiring.token, 'viewer');
    expect(beforeMetadata).toMatchObject({ state: 'ok', share: { expiresAt: expiring.expiresAt } });
    if (beforeMetadata.state !== 'ok') throw new Error('share should still be active');
    await expect(before.readContent(beforeMetadata, 'viewer')).resolves.toMatchObject({
      state: 'ok', share: { expiresAt: expiring.expiresAt },
    });
  });
});
