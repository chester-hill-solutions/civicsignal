import { readFile } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createWorkspaceAccess } from '../src/web/workspace-access.server';
import { workspaceRoleDefinitions } from '../src/web/workspace-role-policy';

const actor = (userId: string, workspaceId = 'workspace-a') => ({ userId, workspaceId });
const owner = actor('owner');
const manager = actor('manager');
const managerAsViewer = actor('manager', 'workspace-b');

function beforeMemberDelete(db: D1Database, change: () => Promise<unknown>): D1Database {
  return new Proxy(db, {
    get(database, property) {
      if (property !== 'prepare') return Reflect.get(database, property);
      return (query: string) => {
        const statement = database.prepare(query);
        if (!query.includes('DELETE FROM workspace_member AS target')) return statement;
        return new Proxy(statement, {
          get(prepared, name) {
            if (name !== 'bind') return Reflect.get(prepared, name);
            return (...values: Parameters<D1PreparedStatement['bind']>) => new Proxy(prepared.bind(...values), {
              get(bound, method) {
                if (method !== 'run') return Reflect.get(bound, method);
                return async () => {
                  await change();
                  return bound.run();
                };
              },
            });
          },
        });
      };
    },
  });
}


describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('CivicSignal workspace membership in D1', () => {
  const name = 'civicsignal-workspace-membership';
  let worker: Miniflare;
  let db: D1Database;
  let access: ReturnType<typeof createWorkspaceAccess>;

  beforeAll(async () => {
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name,
      compatibilityDate: '2026-10-22',
      env: { APP_AUTH_DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    db = await worker.getD1Database('APP_AUTH_DB', name);
    for (const file of ['0001_browser_auth.sql', '0002_workspace_membership.sql', '0003_workspace_policy_files.sql']) {
      const ddl = await readFile(`services/home/auth-migrations/${file}`, 'utf8');
      await db.batch(ddl.split(';').filter(statement => statement.trim()).map(statement => db.prepare(statement)));
    }
    access = createWorkspaceAccess(db);
  });

  beforeEach(async () => {
    await db.batch([
      db.prepare('DELETE FROM workspace'),
      db.prepare('DELETE FROM user'),
      db.prepare("INSERT INTO workspace(id, name, slug) VALUES ('workspace-a', 'A workspace', 'research'), ('workspace-b', 'B workspace', 'research')"),
      db.prepare(`INSERT INTO user(id, name, email, email_verified) VALUES
        ('owner', 'Owner', 'owner@research.example', 1),
        ('manager', 'Manager', 'manager@research.example', 1),
        ('peer', 'Peer admin', 'peer@research.example', 1),
        ('member', 'Member', 'member@research.example', 1),
        ('new', 'New member', 'new+pilot@research.example', 1),
        ('staff', 'Staff outsider', 'staff@chsolutions.ca', 1),
        ('unverified', 'Unverified', 'unverified@research.example', 0)`),
      db.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES
        ('owner-a', 'workspace-a', 'owner', 'owner'),
        ('manager-a', 'workspace-a', 'manager', 'admin'),
        ('peer-a', 'workspace-a', 'peer', 'admin'),
        ('member-a', 'workspace-a', 'member', 'member'),
        ('manager-b', 'workspace-b', 'manager', 'viewer'),
        ('member-b', 'workspace-b', 'member', 'owner')`),
    ]);
  });

  afterAll(async () => { await worker?.dispose(); });

  it('keeps the CHS role hierarchy aligned with the migrated workspace role catalog', async () => {
    const { results } = await db.prepare('SELECT id, rank FROM workspace_role WHERE workspace_id IS NULL ORDER BY rank DESC').all();
    expect(results).toEqual(workspaceRoleDefinitions.map(({ id, rank }) => ({ id, rank })));
  });

  it('grants workspace capabilities from the selected membership and conceals other workspaces', async () => {
    expect(await access.listWorkspaces('manager')).toEqual([
      { id: 'workspace-a', name: 'A workspace', role: 'admin' },
      { id: 'workspace-b', name: 'B workspace', role: 'viewer' },
    ]);
    expect(await access.requireWorkspace(owner)).toMatchObject({ role: 'owner', canManageMembers: true, canWritePolicy: true });
    expect(await access.requireWorkspace(manager, 'manage-members')).toMatchObject({ role: 'admin', canManageMembers: true, canWritePolicy: true });
    expect(await access.requireWorkspace(actor('member'), 'write-policy')).toMatchObject({ role: 'member', canManageMembers: false, canWritePolicy: true });
    expect(await access.requireWorkspace(managerAsViewer)).toMatchObject({ role: 'viewer', canManageMembers: false, canWritePolicy: false });
    await expect(access.requireWorkspace(managerAsViewer, 'write-policy')).rejects.toMatchObject({ status: 403 });
    await expect(access.listMembers(managerAsViewer)).rejects.toMatchObject({ status: 403 });
    await expect(access.requireWorkspace(actor('staff'))).rejects.toMatchObject({ status: 404 });
    await expect(access.requireWorkspace(actor('staff', 'absent-workspace'))).rejects.toMatchObject({ status: 404 });
    await expect(access.addMember({ ...actor('staff'), email: 'new+pilot@research.example', role: 'member' })).rejects.toMatchObject({ status: 404 });
    expect(await access.listWorkspaces('staff')).toEqual([]);
    expect((await access.listMembers(manager)).map(member => member.userId)).toEqual(['manager', 'member', 'owner', 'peer']);
  });

  it('adds an existing verified identity by exact normalized email once, including on concurrent submission', async () => {
    const args = { ...manager, email: ' New+Pilot@Research.Example ', role: 'member' };
    const results = await Promise.allSettled([access.addMember(args), access.addMember(args)]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results).toContainEqual(expect.objectContaining({ status: 'rejected', reason: expect.objectContaining({ code: 'already-member' }) }));
    expect(await access.listWorkspaces('new')).toEqual([{ id: 'workspace-a', name: 'A workspace', role: 'member' }]);
    expect(await db.prepare('SELECT invited_by FROM workspace_member WHERE workspace_id = ? AND user_id = ?')
      .bind('workspace-a', 'new').first()).toEqual({ invited_by: 'manager' });
    await expect(access.addMember({ ...manager, email: 'not an email', role: 'viewer' })).rejects.toMatchObject({ code: 'invalid-email' });
    await expect(access.addMember({ ...manager, email: 'unverified@research.example', role: 'viewer' })).rejects.toMatchObject({ code: 'not-found' });
    await expect(access.addMember({ ...manager, email: 'new@research.example', role: 'viewer' })).rejects.toMatchObject({ code: 'not-found' });
    await expect(access.addMember({ ...managerAsViewer, email: args.email, role: 'viewer' })).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('changes roles strictly below the actor, only in the selected workspace', async () => {
    await access.changeMemberRole({ ...manager, membershipId: 'member-a', role: 'viewer' });
    expect(await access.requireWorkspace(actor('member'))).toMatchObject({ role: 'viewer', canWritePolicy: false });
    expect(await access.requireWorkspace(actor('member', 'workspace-b'))).toMatchObject({ role: 'owner', canWritePolicy: true });
    await expect(access.changeMemberRole({ ...manager, membershipId: 'member-a', role: 'admin' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(access.changeMemberRole({ ...manager, membershipId: 'member-a', role: 'superuser' })).rejects.toMatchObject({ code: 'invalid-role' });
    await expect(access.changeMemberRole({ ...manager, membershipId: 'peer-a', role: 'viewer' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(access.changeMemberRole({ ...manager, membershipId: 'owner-a', role: 'viewer' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(access.changeMemberRole({ ...manager, membershipId: 'manager-a', role: 'viewer' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(access.changeMemberRole({ ...owner, membershipId: 'owner-a', role: 'viewer' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(access.changeMemberRole({ ...manager, membershipId: 'missing-id', role: 'viewer' })).rejects.toMatchObject({ code: 'not-found' });
    await expect(access.addMember({ ...manager, email: 'new+pilot@research.example', role: 'admin' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(access.addMember({ ...owner, email: 'new+pilot@research.example', role: 'owner' })).rejects.toMatchObject({ code: 'forbidden' });
    await access.changeMemberRole({ ...owner, membershipId: 'member-a', role: 'admin' });
    expect(await access.requireWorkspace(actor('member'))).toMatchObject({ role: 'admin', canManageMembers: true });
  });

  it('blocks removing oneself, an owner, a peer admin, and any membership outside the selected workspace', async () => {
    for (const membershipId of ['manager-a', 'owner-a', 'peer-a']) {
      await expect(access.removeMember({ ...manager, membershipId })).rejects.toMatchObject({ code: 'forbidden' });
    }
    await expect(access.removeMember({ ...owner, membershipId: 'owner-a' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(access.removeMember({ ...manager, membershipId: 'member-b' })).rejects.toMatchObject({ code: 'not-found' });
    await expect(access.removeMember({ ...managerAsViewer, membershipId: 'member-b' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(access.removeMember({ ...actor('staff'), membershipId: 'member-a' })).rejects.toMatchObject({ code: 'not-found' });
    await access.removeMember({ ...owner, membershipId: 'peer-a' });
    expect((await access.listMembers(owner)).map(member => member.membershipId)).toEqual(['manager-a', 'member-a', 'owner-a']);
  });

  it('revokes only the selected membership and leaves shared content, authorship, and re-added memberships intact', async () => {
    await db.batch([
      db.prepare("INSERT INTO policy_file(workspace_id, id, title, created_by) VALUES ('workspace-a', 'file', 'Shared file', 'member')"),
      db.prepare(`INSERT INTO policy_file_note(workspace_id, file_id, id, author_id, body)
        VALUES ('workspace-a', 'file', 'note', 'member', 'Existing contribution')`),
    ]);
    await access.removeMember({ ...manager, membershipId: 'member-a' });
    await expect(access.requireWorkspace(actor('member'))).rejects.toMatchObject({ code: 'not-found' });
    expect(await access.listWorkspaces('member')).toEqual([{ id: 'workspace-b', name: 'B workspace', role: 'owner' }]);
    expect(await db.prepare("SELECT created_by FROM policy_file WHERE id = 'file'").first()).toEqual({ created_by: 'member' });
    expect(await db.prepare("SELECT author_id, body FROM policy_file_note WHERE id = 'note'").first())
      .toEqual({ author_id: 'member', body: 'Existing contribution' });

    await access.addMember({ ...manager, email: 'member@research.example', role: 'viewer' });
    const readded = (await access.listMembers(manager)).find(member => member.userId === 'member');
    expect(readded).toMatchObject({ role: 'viewer', membershipId: expect.not.stringMatching(/^member-a$/u) });
    await expect(access.removeMember({ ...manager, membershipId: 'member-a' })).rejects.toMatchObject({ code: 'not-found' });
    await expect(access.changeMemberRole({ ...manager, membershipId: 'member-a', role: 'member' })).rejects.toMatchObject({ code: 'not-found' });
    expect(await access.requireWorkspace(actor('member'))).toMatchObject({ role: 'viewer' });
  });

  it.each([
    ['workspace.read', 'not-found'], ['workspace.members.manage', 'forbidden'],
  ])('rechecks %s inside the deletion after the actor passed the initial guard', async (feature, code) => {
    const accessWithChange = createWorkspaceAccess(beforeMemberDelete(db, () => db.prepare(`
      INSERT INTO workspace_feature_permission(id, workspace_id, role_id, feature_id, allowed)
      VALUES ('pending-denial', 'workspace-a', 'admin', ?, 0)
    `).bind(feature).run()));
    await expect(accessWithChange.removeMember({ ...manager, membershipId: 'member-a' })).rejects.toMatchObject({ code });
    expect(await access.requireWorkspace(actor('member'))).toMatchObject({ role: 'member' });
  });

  it('omits a membership from the workspace list when read access is explicitly denied in that workspace', async () => {
    expect(await access.listWorkspaces('manager')).toHaveLength(2);
    await db.prepare(`INSERT INTO workspace_feature_permission(id, workspace_id, role_id, feature_id, allowed)
      VALUES ('deny-read-b', 'workspace-b', 'viewer', 'workspace.read', 0)`).run();
    expect(await access.listWorkspaces('manager')).toEqual([{ id: 'workspace-a', name: 'A workspace', role: 'admin' }]);
    await expect(access.requireWorkspace(managerAsViewer)).rejects.toMatchObject({ code: 'not-found' });
    expect(await access.requireWorkspace(manager)).toMatchObject({ role: 'admin', canManageMembers: true });
  });

  it('applies workspace-specific permission denials even after the caller loaded controls', async () => {
    expect(await access.requireWorkspace(manager)).toMatchObject({ canManageMembers: true, canWritePolicy: true });
    await db.prepare(`INSERT INTO workspace_feature_permission(id, workspace_id, role_id, feature_id, allowed)
      VALUES ('deny-manage-a', 'workspace-a', 'admin', 'workspace.members.manage', 0)`).run();
    expect(await access.requireWorkspace(manager)).toMatchObject({ canManageMembers: false, canWritePolicy: true });
    await expect(access.addMember({ ...manager, email: 'new+pilot@research.example', role: 'viewer' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(access.changeMemberRole({ ...manager, membershipId: 'member-a', role: 'viewer' })).rejects.toMatchObject({ code: 'forbidden' });
    expect(await access.requireWorkspace(managerAsViewer)).toMatchObject({ role: 'viewer' });
  });
});
