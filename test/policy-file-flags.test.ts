import { splitSqlStatements } from './helpers/home-migrations';
import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPolicyFileDismissals, createPolicyFileFlags, createPolicyFileReviewState } from '../src/web/policy-file-flags.server';

const owner = { workspaceId: 'flags', userId: 'owner', fileId: 'file' };
const writer = { ...owner, userId: 'writer' };
const viewer = { ...owner, userId: 'viewer' };
const other = { workspaceId: 'other', userId: 'owner', fileId: 'foreign' };

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('file-scoped feed flags in D1', () => {
  let worker: Miniflare;
  let db: D1Database;
  let flags: ReturnType<typeof createPolicyFileFlags>;
  let dismissals: ReturnType<typeof createPolicyFileDismissals>;
  let reviewState: ReturnType<typeof createPolicyFileReviewState>;

  beforeAll(async () => {
    const name = 'policy-file-flags-test';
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
      await db.batch(splitSqlStatements(ddl).map(statement => db.prepare(statement)));
    }
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES ('flags','Flags'),('other','Other')"),
      db.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner','owner@example.test',1),('writer','Writer','writer@example.test',1),
        ('viewer','Viewer','viewer@example.test',1)`),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('owner-flags','flags','owner','owner'),('writer-flags','flags','writer','member'),
        ('viewer-flags','flags','viewer','viewer'),('owner-other','other','owner','owner')`),
      db.prepare("INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES ('flags','file','Flags','owner'),('other','file','Other','owner')"),
    ]);
    flags = createPolicyFileFlags(db);
    dismissals = createPolicyFileDismissals(db);
    reviewState = createPolicyFileReviewState(db);
  });
  afterAll(async () => { await worker?.dispose(); });

  it('sets, lists and clears flags for a file member', async () => {
    expect(await flags.set({ ...owner, recordKey: 'committee:meeting:14', flag: 'priority' })).toBe(true);
    expect(await flags.set({ ...owner, recordKey: 'committee:meeting:14', flag: 'review' })).toBe(true);
    expect(await flags.set({ ...owner, recordKey: 'committee:meeting:14', flag: 'priority' })).toBe(true);
    expect(await flags.list(owner, ['committee:meeting:14'])).toEqual([
      { recordKey: 'committee:meeting:14', flag: 'review', createdAt: expect.any(Number) },
      { recordKey: 'committee:meeting:14', flag: 'priority', createdAt: expect.any(Number) },
    ]);
    expect(await flags.clear({ ...owner, recordKey: 'committee:meeting:14', flag: 'priority' })).toBe(true);
    expect(await flags.clear({ ...owner, recordKey: 'committee:meeting:14', flag: 'priority' })).toBe(false);
    expect(await flags.list(owner)).toEqual([{ recordKey: 'committee:meeting:14', flag: 'review', createdAt: expect.any(Number) }]);
  });

  it('allows reads by viewers but refuses flags for viewers and other tenants', async () => {
    expect(await flags.list(viewer)).toHaveLength(1);
    await expect(flags.set({ ...viewer, recordKey: 'committee:meeting:15', flag: 'follow-up' }))
      .rejects.toMatchObject({ status: 403 });
    await expect(flags.set({ ...other, recordKey: 'committee:meeting:15', flag: 'follow-up' }))
      .rejects.toMatchObject({ status: 404 });
    await expect(flags.list(other)).rejects.toMatchObject({ status: 404 });
  });

  it('dismisses a record-term pair without deleting the record', async () => {
    expect(await dismissals.set({ ...owner, recordKey: 'committee:meeting:14', term: 'Cosmetic', reason: 'term-ambiguity' })).toBe(true);
    expect((await dismissals.list(owner)).map(item => ({ recordKey: item.recordKey, term: item.term, reason: item.reason, createdBy: item.createdBy })))
      .toEqual([{ recordKey: 'committee:meeting:14', term: 'cosmetic', reason: 'term-ambiguity', createdBy: 'Owner' }]);
    expect(await dismissals.clear({ ...owner, recordKey: 'committee:meeting:14', term: 'cosmetic' })).toBe(true);
    expect(await dismissals.list(owner)).toEqual([]);
    await expect(dismissals.set({ ...viewer, recordKey: 'committee:meeting:15', term: 'cosmetic', reason: 'off-topic' }))
      .rejects.toMatchObject({ status: 403 });
  });

  it('keeps a per-user-per-file Reviewed baseline, writable by any file reader', async () => {
    expect(await reviewState.read(owner)).toBeNull();
    expect(await reviewState.markReviewed(owner, '2026-12-06T15:04:00.000Z')).toBe('2026-12-06');
    expect(await reviewState.read(owner)).toBe('2026-12-06');
    // Personal state: another member's baseline is untouched, and a viewer
    // (file-read membership) may move only their own baseline.
    expect(await reviewState.read(writer)).toBeNull();
    expect(await reviewState.markReviewed(viewer, '2026-12-05T00:00:00.000Z')).toBe('2026-12-05');
    expect(await reviewState.read(viewer)).toBe('2026-12-05');
    expect(await reviewState.read(owner)).toBe('2026-12-06');
    await expect(reviewState.markReviewed(owner, 'not-a-date')).rejects.toMatchObject({ status: 400 });
    await expect(reviewState.read(other)).rejects.toMatchObject({ status: 404 });
    await expect(reviewState.markReviewed(other, '2026-12-06T00:00:00.000Z')).rejects.toMatchObject({ status: 404 });
  });

  it('rejects invalid flags and record keys without writing', async () => {
    await expect(flags.set({ ...owner, recordKey: 'record', flag: 'urgent' as never })).rejects.toMatchObject({ status: 400 });
    await expect(flags.set({ ...owner, recordKey: '', flag: 'review' })).rejects.toMatchObject({ status: 400 });
    expect(await flags.list(writer)).toHaveLength(1);
  });
});
