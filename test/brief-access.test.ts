import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createBriefAccess } from '../src/web/brief-access.server';
import { workerdAuthD1 } from './helpers/workerd-auth-d1';

const owner = { workspaceId: 'brief-workspace', userId: 'owner', fileId: 'file' };
const writer = { ...owner, userId: 'writer' };
const viewer = { ...owner, userId: 'viewer' };
const outsider = { ...owner, userId: 'outsider' };
const otherWorkspace = { ...owner, workspaceId: 'other-workspace' };

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('brief access helper in D1', () => {
  let harness: Awaited<ReturnType<typeof workerdAuthD1>>;
  let db: D1Database;
  let briefAccess: ReturnType<typeof createBriefAccess>;

  beforeAll(async () => {
    harness = await workerdAuthD1('brief-access-test');
    db = harness.db;
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES ('brief-workspace','Briefs'), ('other-workspace','Elsewhere')"),
      db.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner','owner@example.test',1), ('writer','Writer','writer@example.test',1),
        ('viewer','Viewer','viewer@example.test',1), ('outsider','Outsider','outsider@example.test',1)`),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('owner-brief','brief-workspace','owner','owner'), ('writer-brief','brief-workspace','writer','member'),
        ('viewer-brief','brief-workspace','viewer','viewer'), ('owner-other','other-workspace','owner','owner')`),
      db.prepare(`INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES
        ('brief-workspace','file','Authored brief fixture','owner'), ('other-workspace','foreign-file','Elsewhere','owner')`),
    ]);
    briefAccess = createBriefAccess(db);
  });
  afterAll(async () => { await harness?.dispose(); });

  it('resolves read and write from the existing gates', async () => {
    expect(await briefAccess.access(owner)).toMatchObject({
      canRead: true, canWrite: true, canReadDrafts: true, canReadFinalOnly: false,
      workspace: { id: 'brief-workspace', name: 'Briefs', role: 'owner' },
      file: { id: 'file', title: 'Authored brief fixture' },
    });
    expect(await briefAccess.access(writer))
      .toMatchObject({ canRead: true, canWrite: true, canReadDrafts: true, canReadFinalOnly: false });
    expect(await briefAccess.access(viewer))
      .toMatchObject({ canRead: true, canWrite: false, canReadDrafts: false, canReadFinalOnly: true });
    await expect(briefAccess.access(outsider)).rejects.toMatchObject({ status: 404 });
    await expect(briefAccess.access(otherWorkspace)).rejects.toMatchObject({ status: 404 });
    await expect(briefAccess.access({ ...owner, fileId: 'missing' })).rejects.toMatchObject({ status: 404 });
  });

  it('requires write for editors and refuses viewers', async () => {
    expect((await briefAccess.requireBriefWrite(writer)).file.id).toBe('file');
    await expect(briefAccess.requireBriefWrite(viewer)).rejects.toMatchObject({ status: 403 });
    await expect(briefAccess.requireBriefWrite(outsider)).rejects.toMatchObject({ status: 404 });
  });

  it('follows a workspace permission override for the member role', async () => {
    await db.prepare(`INSERT INTO workspace_feature_permission(id, workspace_id, role_id, feature_id, allowed)
      VALUES ('override', 'brief-workspace', 'member', 'workspace.policy.write', 0)`).run();
    try {
      expect(await briefAccess.access(writer))
        .toMatchObject({ canRead: true, canWrite: false, canReadDrafts: false, canReadFinalOnly: true });
      await expect(briefAccess.requireBriefWrite(writer)).rejects.toMatchObject({ status: 403 });
    } finally {
      await db.prepare("DELETE FROM workspace_feature_permission WHERE id = 'override'").run();
    }
  });
});
