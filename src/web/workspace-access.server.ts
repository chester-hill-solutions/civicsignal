import { canAccessWorkspaceFeature, getWorkspaceMemberRoleId, getWorkspacesForUser } from '@chester-hill-solutions/auth-d1';
import { EmailSchema } from '@chester-hill-solutions/validation';
import { drizzle } from 'drizzle-orm/d1';

export const workspaceRoles = ['owner', 'admin', 'member', 'viewer'] as const;
export type WorkspaceRole = typeof workspaceRoles[number];
export type WorkspaceSummary = { id: string; name: string; role: WorkspaceRole };
export type WorkspaceMember = { userId: string; name: string; email: string; role: WorkspaceRole };

type WorkspaceActor = { userId: string; workspaceId: string };
type WorkspacePermission = keyof typeof featureIds;
const featureIds = {
  read: 'workspace.read',
  'write-policy': 'workspace.policy.write',
  'manage-members': 'workspace.members.manage',
} as const;

const errorStatus = {
  forbidden: 403, 'not-found': 404, 'invalid-email': 400, 'invalid-role': 400,
  'already-member': 409, unavailable: 503,
} as const;

export class WorkspaceAccessError extends Error {
  readonly status: typeof errorStatus[keyof typeof errorStatus];

  constructor(readonly code: keyof typeof errorStatus) {
    super(code);
    this.name = 'WorkspaceAccessError';
    this.status = errorStatus[code];
  }
}

function supportedRole<T extends { role: string | null }>(row: T): row is T & { role: WorkspaceRole } {
  return workspaceRoles.some(role => role === row.role);
}

function subordinateRole(role: string, managerRole: WorkspaceRole): WorkspaceRole {
  const supported = workspaceRoles.find(value => value === role);
  if (!supported) throw new WorkspaceAccessError('invalid-role');
  if (workspaceRoles.indexOf(supported) <= workspaceRoles.indexOf(managerRole)) throw new WorkspaceAccessError('forbidden');
  return supported;
}

async function readDatabase<T>(operation: Promise<T>): Promise<T> {
  return operation.catch(() => { throw new WorkspaceAccessError('unavailable'); });
}

// Repeat the permission at the write so a concurrent role change cannot authorize a stale request.
// As in the CHS feature check, a workspace rule takes priority over the global default.
const actingManager = `WITH manager AS (
  SELECT membership.user_id, role.rank
  FROM workspace_member AS membership
  JOIN workspace_role AS role ON role.id = membership.role_id
  WHERE membership.workspace_id = ?1 AND membership.user_id = ?2
    AND role.workspace_id IS NULL AND role.id IN ('owner', 'admin')
    AND COALESCE((
      SELECT permission.allowed FROM workspace_feature_permission AS permission
      WHERE permission.role_id = role.id AND permission.feature_id = 'workspace.members.manage'
        AND (permission.workspace_id = membership.workspace_id OR permission.workspace_id IS NULL)
      ORDER BY permission.workspace_id IS NULL LIMIT 1
    ), 0) = 1
)`;

export function createWorkspaceAccess(binding: D1Database) {
  const db = drizzle(binding);
  const allowed = (actor: WorkspaceActor, permission: WorkspacePermission) => readDatabase(
    canAccessWorkspaceFeature(db, { ...actor, featureId: featureIds[permission] }, { bypassCache: true }),
  );

  async function workspaceMemberships(userId: string): Promise<WorkspaceSummary[]> {
    const rows = await readDatabase(getWorkspacesForUser(db, userId));
    return rows.map(row => ({ id: row.id, name: row.name ?? row.id, role: row.roleId }))
      .filter(supportedRole).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  async function listWorkspaces(userId: string): Promise<WorkspaceSummary[]> {
    const memberships = await workspaceMemberships(userId);
    const readable = await Promise.all(memberships.map(async workspace =>
      await allowed({ userId, workspaceId: workspace.id }, 'read') ? workspace : null));
    return readable.filter(workspace => workspace !== null);
  }

  async function requireWorkspace(actor: WorkspaceActor, permission: WorkspacePermission = 'read') {
    const workspace = (await workspaceMemberships(actor.userId)).find(row => row.id === actor.workspaceId);
    if (!workspace || !await allowed(actor, 'read')) throw new WorkspaceAccessError('not-found');
    const [canManageMembers, canWritePolicy] = await Promise.all([
      (workspace.role === 'owner' || workspace.role === 'admin') && allowed(actor, 'manage-members'),
      workspace.role !== 'viewer' && allowed(actor, 'write-policy'),
    ]);
    if ((permission === 'manage-members' && !canManageMembers) || (permission === 'write-policy' && !canWritePolicy)) {
      throw new WorkspaceAccessError('forbidden');
    }
    return { ...workspace, canManageMembers, canWritePolicy };
  }

  async function listMembers(actor: WorkspaceActor): Promise<WorkspaceMember[]> {
    await requireWorkspace(actor, 'manage-members');
    const { results } = await readDatabase(binding.prepare(`${actingManager}
      SELECT member.user_id AS userId, account.name, account.email, member.role_id AS role
      FROM manager CROSS JOIN workspace_member AS member
      JOIN user AS account ON account.id = member.user_id
      WHERE member.workspace_id = ?1
      ORDER BY account.name COLLATE NOCASE, account.email, account.id
    `).bind(actor.workspaceId, actor.userId).all<Omit<WorkspaceMember, 'role'> & { role: string }>());
    return results.filter(supportedRole);
  }

  async function addMember(actor: WorkspaceActor & { email: string; role: string }): Promise<void> {
    const manager = await requireWorkspace(actor, 'manage-members');
    const role = subordinateRole(actor.role, manager.role);
    const parsed = EmailSchema.safeParse(actor.email.trim());
    if (!parsed.success || parsed.data.length > 254) throw new WorkspaceAccessError('invalid-email');
    const email = parsed.data;

    const { results: targets } = await readDatabase(binding.prepare(`
      SELECT id FROM user WHERE email_verified = 1 AND lower(trim(email)) = ? LIMIT 2
    `).bind(email).all<{ id: string }>());
    if (targets.length !== 1) throw new WorkspaceAccessError('not-found');
    const targetId = targets[0].id;
    if (targetId === actor.userId) throw new WorkspaceAccessError('forbidden');
    const { meta } = await readDatabase(binding.prepare(`${actingManager}
      INSERT INTO workspace_member(id, workspace_id, user_id, role_id, invited_by)
      SELECT ?3, ?1, account.id, desired.id, manager.user_id
      FROM manager CROSS JOIN workspace_role AS desired CROSS JOIN user AS account
      WHERE desired.id = ?4 AND desired.workspace_id IS NULL AND desired.rank < manager.rank
        AND account.id = ?5 AND account.id <> manager.user_id AND account.email_verified = 1
        AND lower(trim(account.email)) = ?6
      ON CONFLICT(workspace_id, user_id) DO NOTHING
    `).bind(actor.workspaceId, actor.userId, crypto.randomUUID(), role, targetId, email).run());
    if (meta.changes === 1) return;

    await requireWorkspace(actor, 'manage-members');
    if (await readDatabase(getWorkspaceMemberRoleId(db, { userId: targetId, workspaceId: actor.workspaceId }))) {
      throw new WorkspaceAccessError('already-member');
    }
    throw new WorkspaceAccessError('forbidden');
  }

  async function changeMemberRole(actor: WorkspaceActor & { memberUserId: string; role: string }): Promise<void> {
    const manager = await requireWorkspace(actor, 'manage-members');
    const role = subordinateRole(actor.role, manager.role);
    if (actor.memberUserId === actor.userId) throw new WorkspaceAccessError('forbidden');
    const { meta } = await readDatabase(binding.prepare(`${actingManager}
      UPDATE workspace_member AS target SET role_id = ?3
      WHERE target.workspace_id = ?1 AND target.user_id = ?4
        AND EXISTS (
          SELECT 1 FROM manager
          JOIN workspace_role AS current ON current.id = target.role_id
          JOIN workspace_role AS desired ON desired.id = ?3
          WHERE current.workspace_id IS NULL AND current.rank < manager.rank
            AND desired.workspace_id IS NULL AND desired.rank < manager.rank
            AND target.user_id <> manager.user_id
        )
    `).bind(actor.workspaceId, actor.userId, role, actor.memberUserId).run());
    if (meta.changes === 1) return;

    await requireWorkspace(actor, 'manage-members');
    if (!await readDatabase(getWorkspaceMemberRoleId(db, { userId: actor.memberUserId, workspaceId: actor.workspaceId }))) {
      throw new WorkspaceAccessError('not-found');
    }
    throw new WorkspaceAccessError('forbidden');
  }

  return { listWorkspaces, requireWorkspace, listMembers, addMember, changeMemberRole };
}
