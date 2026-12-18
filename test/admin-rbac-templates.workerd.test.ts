import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAdminRbacTemplates } from '../src/admin/rbac-templates.server';
import { createWorkspaceAccess } from '../src/web/workspace-access.server';
import { workspaceCapabilities, workspaceRoles, type WorkspaceCapability } from '../src/web/workspace-role-policy';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('admin global RBAC templates in local Workerd D1', () => {
  let worker: Miniflare;
  let database: D1Database;
  let templates: ReturnType<typeof createAdminRbacTemplates>;
  let access: ReturnType<typeof createWorkspaceAccess>;

  beforeAll(async () => {
    const name = 'admin-rbac-templates-workerd-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(database);
    templates = createAdminRbacTemplates(database);
    access = createWorkspaceAccess(database);

    const initial = await templates.listTemplates();
    expect(initial.map(template => template.roleId)).toEqual(workspaceRoles);
    expect(initial.every(template => template.version === 1)).toBe(true);
    expect(initial.map(template => Object.keys(template.capabilities).filter(featureId => template.capabilities[featureId as WorkspaceCapability]))).toEqual([
      ['workspace.read', 'workspace.policy.write', 'workspace.members.manage', 'workspace.roles.manage',
        'workspace.brief.publish.internal', 'workspace.brief.publish.external', 'workspace.items.assign', 'workspace.owner'],
      ['workspace.read', 'workspace.policy.write', 'workspace.members.manage', 'workspace.roles.manage',
        'workspace.brief.publish.internal', 'workspace.brief.publish.external', 'workspace.items.assign'],
      ['workspace.read', 'workspace.policy.write', 'workspace.brief.publish.internal', 'workspace.items.assign'],
      ['workspace.read'],
    ]);
  }, 30_000);

  beforeEach(async () => {
    await database.batch([
      database.prepare('DELETE FROM workspace'),
      database.prepare('DELETE FROM user'),
      database.prepare(`INSERT INTO workspace(id, name) VALUES
        ('fallback', 'Fallback'), ('override', 'Override'), ('assigned', 'Assigned')`),
      database.prepare(`INSERT INTO user(id, name, email, email_verified) VALUES
        ('staff', 'Staff', 'staff@rbac.example', 1),
        ('fallback-owner', 'Fallback owner', 'owner@rbac.example', 1),
        ('fallback-user', 'Fallback user', 'fallback@rbac.example', 1),
        ('override-user', 'Override user', 'override@rbac.example', 1)`),
      database.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES
        ('staff-admin', 'assigned', 'staff', 'admin'),
        ('fallback-owner', 'fallback', 'fallback-owner', 'owner'),
        ('fallback-viewer', 'fallback', 'fallback-user', 'viewer'),
        ('override-viewer', 'override', 'override-user', 'viewer')`),
      database.prepare(`INSERT INTO workspace_feature_permission(id, workspace_id, role_id, feature_id, allowed)
        VALUES ('policy-write-deny', 'override', 'viewer', 'workspace.policy.write', 0)`),
      database.prepare(`INSERT INTO workspace_role(id, name, workspace_id, rank, version)
        VALUES ('custom-role', 'Local custom role', 'fallback', 0, 1)`),
      database.prepare(`INSERT INTO workspace_feature_permission(id, workspace_id, role_id, feature_id, allowed)
        VALUES ('custom-role-assign', 'fallback', 'custom-role', 'workspace.items.assign', 1)`),
    ]);
  }, 30_000);

  afterAll(async () => { await worker?.dispose(); }, 30_000);

  it('previews without writes and changes fallback workspaces without overriding local rows', async () => {
    const before = await templates.listTemplates();
    const viewer = before.find(template => template.roleId === 'viewer')!;
    const candidate = { ...viewer.capabilities, 'workspace.policy.write': true };
    const beforeRows = await database.prepare(`SELECT id, allowed FROM workspace_feature_permission
      WHERE workspace_id IS NULL AND role_id = 'viewer' ORDER BY feature_id`).all<{ id: string; allowed: number }>();
    const beforeAudit = await templates.listAudit('viewer');

    const preview = await templates.preview('viewer', candidate);
    expect(preview).toMatchObject({ roleId: 'viewer', version: viewer.version, changed: true,
      diff: [{ featureId: 'workspace.policy.write', from: false, to: true }] });
    const afterPreviewRows = await database.prepare(`SELECT id, allowed FROM workspace_feature_permission
      WHERE workspace_id IS NULL AND role_id = 'viewer' ORDER BY feature_id`).all();
    expect(afterPreviewRows.results).toEqual(beforeRows.results);
    expect(await templates.listAudit('viewer')).toEqual(beforeAudit);

    await templates.apply('staff', 'viewer', candidate, { expectedVersion: viewer.version, reason: 'Enable policy drafting by exception' });
    expect(await access.hasCapability({ userId: 'fallback-user', workspaceId: 'fallback' }, 'workspace.policy.write')).toBe(true);
    expect(await access.hasCapability({ userId: 'override-user', workspaceId: 'override' }, 'workspace.policy.write')).toBe(false);

    const globalRows = await database.prepare(`SELECT COUNT(*) AS count, COUNT(DISTINCT feature_id) AS features
      FROM workspace_feature_permission WHERE workspace_id IS NULL AND role_id = 'viewer'`)
      .first<{ count: number; features: number }>();
    expect(globalRows).toEqual({ count: workspaceCapabilities.length, features: workspaceCapabilities.length });
    expect(await database.prepare(`SELECT allowed FROM workspace_feature_permission
      WHERE workspace_id = 'override' AND role_id = 'viewer' AND feature_id = 'workspace.policy.write'`)
      .first()).toEqual({ allowed: 0 });
  }, 30_000);

  it('applies atomically, rejects stale/concurrent writes, rolls back to a revision, and preserves custom roles', async () => {
    const current = (await templates.listTemplates()).find(template => template.roleId === 'member')!;
    const changed = { ...current.capabilities, 'workspace.members.manage': true };
    const applied = await templates.apply('staff', 'member', changed, {
      expectedVersion: current.version, reason: 'Permit temporary member administration',
    });
    expect(applied).toEqual({ roleId: 'member', version: current.version + 1, changed: true });

    const afterFirst = (await templates.listTemplates()).find(template => template.roleId === 'member')!;
    const staleBefore = await database.prepare(`SELECT feature_id AS featureId, allowed FROM workspace_feature_permission
      WHERE workspace_id IS NULL AND role_id = 'member' ORDER BY feature_id`).all();
    await expect(templates.apply('staff', 'member', current.capabilities, {
      expectedVersion: current.version, reason: 'Stale template write',
    })).rejects.toMatchObject({ code: 'stale-version', status: 409 });
    expect((await templates.listTemplates()).find(template => template.roleId === 'member')?.version).toBe(afterFirst.version);
    const afterStale = await database.prepare(`SELECT feature_id AS featureId, allowed FROM workspace_feature_permission
      WHERE workspace_id IS NULL AND role_id = 'member' ORDER BY feature_id`).all();
    expect(afterStale.results).toEqual(staleBefore.results);
    expect(await templates.listAudit('member')).toHaveLength(1);

    const concurrentA = { ...afterFirst.capabilities, 'workspace.items.assign': false };
    const concurrentB = { ...afterFirst.capabilities, 'workspace.brief.publish.internal': false };
    const race = await Promise.allSettled([
      templates.apply('staff', 'member', concurrentA, { expectedVersion: afterFirst.version, reason: 'Concurrent candidate A' }),
      templates.apply('staff', 'member', concurrentB, { expectedVersion: afterFirst.version, reason: 'Concurrent candidate B' }),
    ]);
    expect(race.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(race.filter(result => result.status === 'rejected')).toHaveLength(1);
    const rejected = race.find(result => result.status === 'rejected');
    expect(rejected).toMatchObject({ status: 'rejected', reason: { code: 'stale-version' } });

    const afterRace = (await templates.listTemplates()).find(template => template.roleId === 'member')!;
    expect(afterRace.version).toBe(afterFirst.version + 1);
    expect(await templates.listAudit('member')).toHaveLength(2);
    const rolledBack = await templates.rollback('staff', 'member', {
      toVersion: afterFirst.version,
      expectedVersion: afterRace.version,
      reason: 'Restore the reviewed member template',
    });
    expect(rolledBack).toEqual({ roleId: 'member', version: afterRace.version + 1, changed: true });
    expect((await templates.listTemplates()).find(template => template.roleId === 'member')?.capabilities).toEqual(changed);
    expect(await templates.listAudit('member')).toHaveLength(3);

    const noOp = await templates.apply('staff', 'member', changed, {
      expectedVersion: rolledBack.version, reason: 'No-op must not create a revision',
    });
    expect(noOp).toEqual({ roleId: 'member', version: rolledBack.version, changed: false });
    expect(await templates.listAudit('member')).toHaveLength(3);

    const custom = await database.prepare(`SELECT allowed FROM workspace_feature_permission
      WHERE workspace_id = 'fallback' AND role_id = 'custom-role' AND feature_id = 'workspace.items.assign'`)
      .first();
    expect(custom).toEqual({ allowed: 1 });
    const globalRows = await database.prepare(`SELECT COUNT(*) AS count, COUNT(DISTINCT feature_id) AS features
      FROM workspace_feature_permission WHERE workspace_id IS NULL AND role_id = 'member'`)
      .first<{ count: number; features: number }>();
    expect(globalRows).toEqual({ count: workspaceCapabilities.length, features: workspaceCapabilities.length });

    const audit = await templates.listAudit('member');
    expect(audit[0]).toMatchObject({ action: 'template.rolled-back', actorUserId: 'staff', version: rolledBack.version,
      reason: 'Restore the reviewed member template', before: { roleId: 'member' }, after: { roleId: 'member', capabilities: changed } });
    await expect(database.prepare('UPDATE admin_rbac_template_audit SET reason = ? WHERE id = ?')
      .bind('tampered', audit[0]!.id).run()).rejects.toThrow(/append-only/u);
    await expect(database.prepare('DELETE FROM admin_rbac_template_audit WHERE id = ?').bind(audit[0]!.id).run())
      .rejects.toThrow(/append-only/u);
  }, 30_000);

  it('keeps workspace.owner immutable and prevents editing a role assigned to the actor anywhere', async () => {
    const initial = await templates.listTemplates();
    const owner = initial.find(template => template.roleId === 'owner')!;
    const admin = initial.find(template => template.roleId === 'admin')!;
    await expect(templates.apply('staff', 'owner', { ...owner.capabilities, 'workspace.owner': false }, {
      expectedVersion: owner.version, reason: 'Attempt to remove ownership',
    })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(templates.apply('staff', 'member', { ...(initial.find(template => template.roleId === 'member')!.capabilities), 'workspace.owner': true }, {
      expectedVersion: initial.find(template => template.roleId === 'member')!.version, reason: 'Attempt to grant ownership',
    })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(templates.apply('staff', 'admin', { ...admin.capabilities, 'workspace.members.manage': false }, {
      expectedVersion: admin.version, reason: 'Actor has admin template assigned in another workspace',
    })).rejects.toMatchObject({ code: 'forbidden', status: 403 });
    await expect(templates.apply('staff', 'custom-role', admin.capabilities, {
      expectedVersion: 1, reason: 'Custom roles remain in workspace role management',
    })).rejects.toMatchObject({ code: 'invalid' });

    const after = await templates.listTemplates();
    expect(after).toEqual(initial);
    expect(await templates.listAudit('owner')).toHaveLength(0);
    expect(await templates.listAudit('admin')).toHaveLength(0);
    const ownerGrants = await database.prepare(`SELECT role_id AS roleId FROM workspace_feature_permission
      WHERE workspace_id IS NULL AND feature_id = 'workspace.owner' AND allowed = 1`).all<{ roleId: string }>();
    expect(ownerGrants.results).toEqual([{ roleId: 'owner' }]);
  }, 30_000);

  it('rejects removal of each owner recovery capability in preview and apply without a write or audit', async () => {
    const owner = (await templates.listTemplates()).find(template => template.roleId === 'owner')!;
    const beforeAudit = await templates.listAudit('owner');
    for (const feature of ['workspace.read', 'workspace.members.manage', 'workspace.roles.manage'] as const) {
      const unsafe = { ...owner.capabilities, [feature]: false };
      await expect(templates.preview('owner', unsafe)).rejects.toMatchObject({ code: 'forbidden', status: 403 });
      await expect(templates.apply('staff', 'owner', unsafe, {
        expectedVersion: owner.version, reason: 'Attempt to disable owner recovery',
      })).rejects.toMatchObject({ code: 'forbidden', status: 403 });
    }
    expect((await templates.listTemplates()).find(template => template.roleId === 'owner')).toEqual(owner);
    expect(await templates.listAudit('owner')).toEqual(beforeAudit);
    const actor = { workspaceId: 'fallback', userId: 'fallback-owner' };
    await expect(access.requireWorkspace(actor, 'manage-members')).resolves.toMatchObject({ role: 'owner', canManageMembers: true });
    await expect(access.requireCapability(actor, 'workspace.roles.manage')).resolves.toMatchObject({ role: 'owner' });
  }, 30_000);

  it('keeps unsafe legacy audit readable, allows repair, and forbids restoring the unsafe revision', async () => {
    const owner = (await templates.listTemplates()).find(template => template.roleId === 'owner')!;
    const legacyVersion = owner.version + 1;
    const unsafe = { ...owner.capabilities, 'workspace.read': false, 'workspace.members.manage': false, 'workspace.roles.manage': false };
    const snapshot = (capabilities: typeof unsafe) => JSON.stringify({ roleId: 'owner', capabilities });
    // Reproduce a pre-safeguard revision in the disposable database, using its original ledger constraints.
    await database.batch([
      database.prepare(`UPDATE workspace_feature_permission SET allowed = 0 WHERE workspace_id IS NULL AND role_id = 'owner'
        AND feature_id IN ('workspace.read', 'workspace.members.manage', 'workspace.roles.manage')`),
      database.prepare("UPDATE admin_rbac_template_version SET version = ?, operation_id = 'legacy-owner' WHERE role_id = 'owner'")
        .bind(legacyVersion),
      database.prepare(`INSERT INTO admin_rbac_template_audit
        (id, role_id, action, actor_user_id, reason, before_json, after_json, version, operation_id, created_at)
        VALUES ('legacy-owner', 'owner', 'template.changed', 'staff', 'Previous runtime policy', ?, ?, ?, 'legacy-owner', ?)`)
        .bind(snapshot(owner.capabilities), snapshot(unsafe), legacyVersion, Date.now()),
    ]);
    const actor = { workspaceId: 'fallback', userId: 'fallback-owner' };
    await expect(access.requireWorkspace(actor)).rejects.toMatchObject({ code: 'not-found' });
    expect((await templates.listTemplates()).find(template => template.roleId === 'owner'))
      .toMatchObject({ version: legacyVersion, capabilities: unsafe });
    const legacyAudit = await templates.listAudit('owner');
    expect(legacyAudit[0]).toMatchObject({ version: legacyVersion, after: { capabilities: unsafe } });

    // Non-recovery owner capabilities still follow the reviewed template.
    const repaired = { ...owner.capabilities, 'workspace.policy.write': false };
    await expect(templates.preview('owner', repaired)).resolves.toMatchObject({
      version: legacyVersion, current: unsafe, candidate: repaired, changed: true,
    });
    expect(await templates.listAudit('owner')).toEqual(legacyAudit);
    await expect(templates.apply('staff', 'owner', repaired, {
      expectedVersion: legacyVersion, reason: 'Restore owner recovery',
    })).resolves.toMatchObject({ version: legacyVersion + 1, changed: true });
    await expect(access.requireWorkspace(actor, 'manage-members')).resolves.toMatchObject({ role: 'owner', canWritePolicy: false });
    await expect(access.requireCapability(actor, 'workspace.roles.manage')).resolves.toMatchObject({ role: 'owner' });
    const repairedAudit = await templates.listAudit('owner');
    expect(repairedAudit[0]).toMatchObject({ version: legacyVersion + 1, before: { capabilities: unsafe }, after: { capabilities: repaired } });
    await expect(templates.rollback('staff', 'owner', {
      toVersion: legacyVersion, expectedVersion: legacyVersion + 1, reason: 'Attempt to restore unsafe owner settings',
    })).rejects.toMatchObject({ code: 'forbidden', status: 403 });
    expect(await templates.listAudit('owner')).toEqual(repairedAudit);
    expect((await templates.listTemplates()).find(template => template.roleId === 'owner'))
      .toMatchObject({ version: legacyVersion + 1, capabilities: repaired });

    await expect(templates.rollback('staff', 'owner', {
      toVersion: owner.version, expectedVersion: legacyVersion + 1, reason: 'Restore the earlier safe revision',
    })).resolves.toMatchObject({ version: legacyVersion + 2, changed: true });
    await expect(access.requireWorkspace(actor, 'manage-members')).resolves.toMatchObject({
      role: 'owner', canWritePolicy: owner.capabilities['workspace.policy.write'],
    });
    await expect(access.requireCapability(actor, 'workspace.roles.manage')).resolves.toMatchObject({ role: 'owner' });
  }, 30_000);
});
