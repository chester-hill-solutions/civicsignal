import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPolicyFileShares } from '../src/web/policy-file-share.server';
import { policyFileSharePath } from '../src/web/policy-file-share';

const owner = { workspaceId: 'shares', userId: 'owner', fileId: 'file' };
const writer = { ...owner, userId: 'writer' };
const viewer = { ...owner, userId: 'viewer' };
const outsider = { workspaceId: 'shares', userId: 'outsider' };
const other = { workspaceId: 'other', userId: 'owner', fileId: 'foreign' };
const day = 24 * 60 * 60 * 1000;
const started = Date.parse('2026-12-05T18:00:00Z');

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
    const directory = 'services/home/auth-migrations';
    for (const file of (await readdir(directory)).filter(path => path.endsWith('.sql')).sort()) {
      const ddl = await readFile(`${directory}/${file}`, 'utf8');
      await db.batch(ddl.split(';').filter(statement => statement.trim()).map(statement => db.prepare(statement)));
    }
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES ('shares','Shares'),('other','Other')"),
      db.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner','owner@example.test',1),('writer','Writer','writer@example.test',1),
        ('viewer','Viewer','viewer@example.test',1),('outsider','Outsider','outsider@example.test',1)`),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('owner-shares','shares','owner','owner'),('writer-shares','shares','writer','member'),
        ('viewer-shares','shares','viewer','viewer'),('owner-other','other','owner','owner')`),
      db.prepare("INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES ('shares','file','Cosmetics','owner'),('other','foreign','Other','owner')"),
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
    await expect(shares.resolve(created.token, 'outsider')).resolves.toEqual({ state: 'not-entitled' });
    await expect(shares.resolve('x'.repeat(43), 'viewer')).resolves.toEqual({ state: 'invalid' });
    await expect(shares.resolve('not-a-token', 'viewer')).resolves.toEqual({ state: 'invalid' });

    const opened = await shares.resolve(created.token, 'viewer');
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
    await expect(shares.resolve(mine.token, 'viewer')).resolves.toEqual({ state: 'revoked' });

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
    await expect(shares.resolve(owners.token, 'owner')).resolves.toEqual({ state: 'revoked' });

    const expiring = await shares.create(owner, { durationDays: 7 });
    const later = createPolicyFileShares(db, { now: () => started + 7 * day });
    await expect(later.resolve(expiring.token, 'viewer')).resolves.toMatchObject({ state: 'expired', expiresAt: expiring.expiresAt });
    const before = createPolicyFileShares(db, { now: () => started + 7 * day - 1000 });
    await expect(before.resolve(expiring.token, 'viewer')).resolves.toMatchObject({
      state: 'ok', share: { expiresAt: expiring.expiresAt },
    });
  });
});
