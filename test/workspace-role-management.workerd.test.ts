import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createWorkspaceAccess } from '../src/web/workspace-access.server';
import { createPolicyFiles } from '../src/web/policy-files.server';
import { createWorkspaceRoleManagement } from '../src/web/workspace-role-management.server';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

const workspaceId = 'custom-rbac-workspace';
const actor = (userId: string) => ({ workspaceId, userId });

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('workspace custom role management in local Workerd D1', () => {
  let worker: Miniflare;
  let database: D1Database;
  let roles: ReturnType<typeof createWorkspaceRoleManagement>;
  let access: ReturnType<typeof createWorkspaceAccess>;

  beforeAll(async () => {
    const name = 'workspace-role-management-workerd-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(database);
    roles = createWorkspaceRoleManagement(database);
    access = createWorkspaceAccess(database);
  });

  beforeEach(async () => {
    await database.batch([
      database.prepare('DELETE FROM workspace'),
      database.prepare('DELETE FROM user'),
      database.prepare('INSERT INTO workspace(id, name) VALUES (?, ?)').bind(workspaceId, 'RBAC test'),
      database.prepare(`INSERT INTO user(id, name, email, email_verified) VALUES
        ('owner', 'Owner', 'owner@rbac.example', 1),
        ('admin', 'Admin', 'admin@rbac.example', 1),
        ('member', 'Member', 'member@rbac.example', 1),
        ('limited', 'Limited manager', 'limited@rbac.example', 1),
        ('target', 'Target', 'target@rbac.example', 1)`),
      database.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES
        ('owner-member', ?, 'owner', 'owner'),
        ('admin-member', ?, 'admin', 'admin'),
        ('member-member', ?, 'member', 'member')`)
        .bind(workspaceId, workspaceId, workspaceId),
    ]);
  });

  afterAll(async () => { await worker?.dispose(); });

  it('migrates the existing built-in defaults into explicit capability mappings', async () => {
    const { results } = await database.prepare(`SELECT role_id AS roleId, feature_id AS featureId
      FROM workspace_feature_permission WHERE workspace_id IS NULL AND allowed = 1`).all<{ roleId: string; featureId: string }>();
    const byRole = new Map<string, Set<string>>();
    for (const row of results) {
      const current = byRole.get(row.roleId) ?? new Set<string>();
      current.add(row.featureId);
      byRole.set(row.roleId, current);
    }

    expect(byRole.get('owner')).toEqual(new Set([
      'workspace.read', 'workspace.policy.write', 'workspace.members.manage', 'workspace.roles.manage',
      'workspace.brief.publish.internal', 'workspace.brief.publish.external', 'workspace.items.assign', 'workspace.owner',
    ]));
    expect(byRole.get('admin')).toEqual(new Set([
      'workspace.read', 'workspace.policy.write', 'workspace.members.manage', 'workspace.roles.manage',
      'workspace.brief.publish.internal', 'workspace.brief.publish.external', 'workspace.items.assign',
    ]));
    expect(byRole.get('member')).toEqual(new Set([
      'workspace.read', 'workspace.policy.write', 'workspace.brief.publish.internal', 'workspace.items.assign',
    ]));
    expect(byRole.get('viewer')).toEqual(new Set(['workspace.read']));
  });

  it('creates read-only scoped roles and atomically audits grants, revocations, and immutable snapshots', async () => {
    const created = await roles.createRole(actor('admin'), { name: 'Policy editor', reason: 'Separate drafting from reading' });
    expect(created).toMatchObject({ name: 'Policy editor', workspaceId, version: 1,
      capabilities: { 'workspace.read': true } });
    expect((await roles.listAudit(actor('admin'), created.roleId)).find(row => row.action === 'role.created'))
      .toMatchObject({
        actorUserId: 'admin', reason: 'Separate drafting from reading', before: null, version: 1,
        after: { roleId: created.roleId, name: 'Policy editor', capabilities: { 'workspace.read': true } },
        createdAt: expect.any(Number),
      });
    await expect(roles.setCapability(actor('admin'), {
      roleId: created.roleId, featureId: 'workspace.owner', allowed: true, expectedVersion: 1,
      reason: 'Reserved owner capability',
    })).rejects.toMatchObject({ code: 'forbidden', status: 403 });
    await expect(database.prepare(`INSERT INTO workspace_feature_permission(
        id, workspace_id, role_id, feature_id, allowed) VALUES (?, ?, ?, 'workspace.owner', 1)`)
      .bind(crypto.randomUUID(), workspaceId, created.roleId).run())
      .rejects.toThrow(/custom workspace roles cannot receive workspace.owner/u);
    expect(await access.requireWorkspace(actor('member'))).toMatchObject({
      role: 'member', canWritePolicy: true, canManageMembers: false,
    });

    await database.prepare('UPDATE workspace_member SET role_id = ? WHERE id = ?')
      .bind(created.roleId, 'member-member').run();
    const files = createPolicyFiles(database);
    const fileInput = { ...actor('member'), operationId: crypto.randomUUID(), title: 'Scoped draft' };
    expect(await access.requireWorkspace(actor('member'))).toMatchObject({
      role: created.roleId, canWritePolicy: false, canManageMembers: false,
    });
    await expect(access.requireWorkspace(actor('member'), 'write-policy')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(files.create(fileInput)).rejects.toMatchObject({ code: 'forbidden' });

    const grant = await roles.setCapability(actor('admin'), {
      roleId: created.roleId, featureId: 'workspace.policy.write', allowed: true, expectedVersion: 1,
      reason: 'Allow trusted editors to draft',
    });
    expect(grant).toMatchObject({ version: 2, changed: true });
    expect(await access.requireWorkspace(actor('member'), 'write-policy')).toMatchObject({ role: created.roleId });
    await expect(files.create(fileInput)).resolves.toBe(fileInput.operationId);

    const revoke = await roles.setCapability(actor('admin'), {
      roleId: created.roleId, featureId: 'workspace.policy.write', allowed: false, expectedVersion: 2,
      reason: 'End the drafting trial',
    });
    expect(revoke).toMatchObject({ version: 3, changed: true });
    // CHS auth-d1 is called with bypassCache on every request; revoked rights do not linger.
    await expect(access.requireWorkspace(actor('member'), 'write-policy')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(files.create(fileInput)).rejects.toMatchObject({ code: 'forbidden' });

    const audit = (await roles.listAudit(actor('admin'), created.roleId)).filter(row => row.action === 'capability.changed');
    expect(audit).toHaveLength(2);
    expect(audit.find(row => row.reason === 'End the drafting trial')).toMatchObject({
      actorUserId: 'admin', reason: 'End the drafting trial', version: 3,
      before: { featureId: 'workspace.policy.write', explicitAllowed: 1, allowed: true },
      after: { featureId: 'workspace.policy.write', explicitAllowed: 0, allowed: false },
      createdAt: expect.any(Number),
    });
    expect(audit.find(row => row.reason === 'Allow trusted editors to draft')).toMatchObject({
      actorUserId: 'admin', reason: 'Allow trusted editors to draft', version: 2,
      before: { featureId: 'workspace.policy.write', explicitAllowed: null, allowed: false },
      after: { featureId: 'workspace.policy.write', explicitAllowed: 1, allowed: true },
    });
    await expect(database.prepare('UPDATE workspace_role_audit SET reason = ? WHERE id = ?')
      .bind('tampered', audit[0].id).run()).rejects.toThrow(/append-only/u);
    await expect(database.prepare('DELETE FROM workspace_role_audit WHERE id = ?').bind(audit[0].id).run())
      .rejects.toThrow(/append-only/u);

    await expect(roles.setCapability(actor('admin'), {
      roleId: created.roleId, featureId: 'workspace.items.assign', allowed: true, expectedVersion: 2,
      reason: 'Stale write',
    })).rejects.toMatchObject({ code: 'stale-version', status: 409 });
    expect((await roles.listAudit(actor('admin'), created.roleId)).filter(row => row.action === 'capability.changed')).toHaveLength(2);
  });

  it('denies a manager grants they do not hold and rejects self-escalation', async () => {
    const limitedRole = await roles.createRole(actor('admin'), { name: 'Role manager', reason: 'Scoped administration' });
    await roles.setCapability(actor('admin'), {
      roleId: limitedRole.roleId, featureId: 'workspace.roles.manage', allowed: true, expectedVersion: 1,
      reason: 'Allow role administration only',
    });
    const targetRole = await roles.createRole(actor('admin'), { name: 'Publication role', reason: 'Prepared for limited manager' });
    await database.prepare('INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES (?, ?, ?, ?)')
      .bind('limited-member', workspaceId, 'limited', limitedRole.roleId).run();

    await expect(roles.setCapability(actor('limited'), {
      roleId: targetRole.roleId, featureId: 'workspace.brief.publish.external', allowed: true, expectedVersion: 1,
      reason: 'Attempt to grant unheld capability',
    })).rejects.toMatchObject({ code: 'forbidden', status: 403 });
    expect(await database.prepare('SELECT version FROM workspace_role WHERE id = ?').bind(targetRole.roleId).first())
      .toEqual({ version: 1 });
    expect(await roles.listAudit(actor('admin'), targetRole.roleId)).toHaveLength(1);

    await expect(access.changeMemberRole({
      ...actor('admin'), membershipId: 'admin-member', role: targetRole.roleId,
    })).rejects.toMatchObject({ code: 'forbidden' });
    expect(await access.requireWorkspace(actor('admin'))).toMatchObject({ role: 'admin', canManageMembers: true });
  });
});
