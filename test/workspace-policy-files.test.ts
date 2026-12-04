import { readFile } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPolicyFiles } from '../src/web/policy-files.server';

const owner = { workspaceId: 'workspace-a', userId: 'owner' };
const writer = { workspaceId: 'workspace-a', userId: 'writer' };
const viewer = { workspaceId: 'workspace-a', userId: 'viewer' };
const outsider = { workspaceId: 'workspace-a', userId: 'outsider' };
const other = { workspaceId: 'workspace-b', userId: 'owner' };

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('shared workspace policy files in D1', () => {
  const name = 'civicsignal-workspace-policy-files';
  let worker: Miniflare;
  let db: D1Database;
  let files: ReturnType<typeof createPolicyFiles>;

  beforeAll(async () => {
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    db = await worker.getD1Database('DB', name);
    for (const file of ['0001_browser_auth.sql', '0002_workspace_membership.sql', '0003_workspace_policy_files.sql']) {
      const ddl = await readFile(`services/home/auth-migrations/${file}`, 'utf8');
      await db.batch(ddl.split(';').filter(statement => statement.trim()).map(statement => db.prepare(statement)));
    }
    await db.batch([
      db.prepare("INSERT INTO workspace(id, name) VALUES ('workspace-a', 'Research'), ('workspace-b', 'Other')"),
      db.prepare(`INSERT INTO user(id, name, email, email_verified) VALUES
        ('owner','Owner','owner@chsolutions.ca',1), ('writer','Writer','writer@chsolutions.ca',1),
        ('viewer','Viewer','viewer@chsolutions.ca',1), ('outsider','Staff outsider','outsider@chsolutions.ca',1)`),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('owner-a','workspace-a','owner','owner'), ('writer-a','workspace-a','writer','member'),
        ('viewer-a','workspace-a','viewer','viewer'), ('owner-b','workspace-b','owner','owner')`),
    ]);
    files = createPolicyFiles(db);
  });
  afterAll(async () => { await worker?.dispose(); });

  it('preserves author and source for notes shared by members and deduplicates retried submissions', async () => {
    const operationId = crypto.randomUUID();
    const create = { ...owner, operationId, title: 'Cosmetics policy' };
    const [fileId, sameFile] = await Promise.all([files.create(create), files.create(create)]);
    expect(sameFile).toBe(fileId);
    await expect(files.create({ ...create, title: 'Another title' })).rejects.toMatchObject({ status: 409 });
    const first = { ...owner, fileId, operationId: crypto.randomUUID(), body: 'Owner’s first note', citation: '', sourceUrl: '' };
    const second = { ...writer, fileId, operationId: crypto.randomUUID(), body: 'Writer’s cited note',
      citation: 'Canada Health Act, s. 8', sourceUrl: 'https://laws-lois.justice.gc.ca/en/acts/C-6/section-8.html' };
    await files.addNote(first);
    await Promise.all([files.addNote(second), files.addNote(second)]);
    const result = await files.read({ ...owner, fileId });
    expect(result.notes).toHaveLength(2);
    expect(result.notes).toEqual(expect.arrayContaining([
      expect.objectContaining({ author: 'Owner', body: first.body }),
      expect.objectContaining({ author: 'Writer', body: second.body, citation: second.citation, sourceUrl: second.sourceUrl }),
    ]));
    expect(await files.read({ ...writer, fileId })).toMatchObject({ notes: result.notes });
    await expect(files.addNote({ ...second, sourceUrl: 'javascript:alert(1)' })).rejects.toMatchObject({ status: 400 });
    await expect(files.addNote({ ...second, body: 'Different retry' })).rejects.toMatchObject({ status: 409 });
  });

  it('checks workspace and role for reads and writes even when file IDs are the same', async () => {
    const operationId = crypto.randomUUID();
    const fileId = await files.create({ ...owner, operationId, title: 'Protected policy' });
    await expect(files.read({ ...other, fileId })).rejects.toMatchObject({ status: 404 });
    await files.create({ ...other, operationId, title: 'Separate policy' });
    expect(await files.read({ ...other, fileId })).toMatchObject({ file: { title: 'Separate policy' }, notes: [] });
    expect(await files.read({ ...viewer, fileId })).toMatchObject({ file: { title: 'Protected policy' } });
    await expect(files.requireLookupAccess({ ...writer, fileId })).resolves.toBeUndefined();
    await expect(files.requireLookupAccess({ ...viewer, fileId })).rejects.toMatchObject({ status: 403 });
    await expect(files.requireLookupAccess({ ...outsider, fileId })).rejects.toMatchObject({ status: 404 });
    await expect(files.requireLookupAccess({ ...writer, fileId: crypto.randomUUID() })).rejects.toMatchObject({ status: 404 });
    await expect(files.addNote({ ...viewer, fileId, operationId: crypto.randomUUID(), body: 'Viewer denied', citation: '', sourceUrl: '' }))
      .rejects.toMatchObject({ status: 403 });
    await expect(files.read({ ...outsider, fileId })).rejects.toMatchObject({ status: 404 });
    await expect(files.create({ ...outsider, operationId: crypto.randomUUID(), title: 'Denied' })).rejects.toMatchObject({ status: 404 });
  });
});
