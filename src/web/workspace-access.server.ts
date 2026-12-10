import { canAccessWorkspaceFeature, getWorkspaceMemberRoleId, getWorkspacesForUser } from '@chester-hill-solutions/auth-d1';
import { EmailSchema } from '@chester-hill-solutions/validation';
import { drizzle } from 'drizzle-orm/d1';
import { assignableWorkspaceRoles, workspaceRoles, type WorkspaceRole } from './workspace-role-policy';
import { workspacePermissionPredicate, workspaceRoleList } from './workspace-permissions';

export type WorkspaceSummary = { id: string; name: string; role: WorkspaceRole };
export type WorkspaceMember = { membershipId: string; userId: string; name: string; email: string; role: WorkspaceRole };

type WorkspaceActor = { userId: string; workspaceId: string };
type WorkspacePermission = keyof typeof featureIds;

/**
 * A workspace the request middleware already authorized, in the exact shape
 * requireWorkspace returns. Readers accept it as an optional last argument so a
 * route that resolved the gate once does not query membership again.
 */
export type ResolvedWorkspace = {
  id: string; name: string; role: WorkspaceRole; canManageMembers: boolean; canWritePolicy: boolean;
};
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
  if (!assignableWorkspaceRoles(managerRole).includes(supported)) throw new WorkspaceAccessError('forbidden');
  return supported;
}

/** Rank check shared with the invitation path: a manager acts only on a strictly lower role. */
export function requireSubordinateRole(role: string, managerRole: WorkspaceRole): WorkspaceRole {
  return subordinateRole(role, managerRole);
}

async function readDatabase<T>(operation: Promise<T>): Promise<T> {
  return operation.catch(() => { throw new WorkspaceAccessError('unavailable'); });
}

// Resolve the acting role and both permissions in the same statement as the directory read or write.
const actingManager = `WITH manager AS (
  SELECT membership.user_id, role.rank
  FROM workspace_member AS membership
  JOIN workspace_role AS role ON role.id = membership.role_id
  WHERE membership.workspace_id = ?1 AND membership.user_id = ?2
    AND role.workspace_id IS NULL AND role.id IN (${workspaceRoleList('workspace.members.manage')})
    AND ${workspacePermissionPredicate(featureIds.read, 'role.id', 'membership.workspace_id')}
    AND ${workspacePermissionPredicate(featureIds['manage-members'], 'role.id', 'membership.workspace_id')}
)`;

const manageableTarget = `current.workspace_id IS NULL AND current.id IN ('admin', 'member', 'viewer')
  AND current.rank < manager.rank AND target.user_id <> manager.user_id`;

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

  async function listMembers(actor: WorkspaceActor, resolved?: ResolvedWorkspace): Promise<WorkspaceMember[]> {
    if (resolved) checkResolvedWorkspace(resolved, actor, 'manage-members');
    else await requireWorkspace(actor, 'manage-members');
    const { results } = await readDatabase(binding.prepare(`${actingManager}
      SELECT member.id AS membershipId, member.user_id AS userId, account.name, account.email, member.role_id AS role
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

  async function rejectUnchangedMember(actor: WorkspaceActor & { membershipId: string }): Promise<never> {
    await requireWorkspace(actor, 'manage-members');
    const target = await readDatabase(binding.prepare('SELECT id FROM workspace_member WHERE workspace_id = ? AND id = ?')
      .bind(actor.workspaceId, actor.membershipId).first<{ id: string }>());
    throw new WorkspaceAccessError(target ? 'forbidden' : 'not-found');
  }

  async function changeMemberRole(actor: WorkspaceActor & { membershipId: string; role: string }): Promise<void> {
    const manager = await requireWorkspace(actor, 'manage-members');
    const role = subordinateRole(actor.role, manager.role);
    const { meta } = await readDatabase(binding.prepare(`${actingManager}
      UPDATE workspace_member AS target SET role_id = ?3
      WHERE target.workspace_id = ?1 AND target.id = ?4
        AND EXISTS (
          SELECT 1 FROM manager
          JOIN workspace_role AS current ON current.id = target.role_id
          JOIN workspace_role AS desired ON desired.id = ?3
          WHERE ${manageableTarget} AND desired.workspace_id IS NULL AND desired.rank < manager.rank
        )
    `).bind(actor.workspaceId, actor.userId, role, actor.membershipId).run());
    if (meta.changes === 1) return;
    await rejectUnchangedMember(actor);
  }

  async function removeMember(actor: WorkspaceActor & { membershipId: string }): Promise<void> {
    await requireWorkspace(actor, 'manage-members');
    const { meta } = await readDatabase(binding.prepare(`${actingManager}
      DELETE FROM workspace_member AS target
      WHERE target.workspace_id = ?1 AND target.id = ?3
        AND EXISTS (
          SELECT 1 FROM manager JOIN workspace_role AS current ON current.id = target.role_id
          WHERE ${manageableTarget}
        )
    `).bind(actor.workspaceId, actor.userId, actor.membershipId).run());
    if (meta.changes === 1) return;
    await rejectUnchangedMember(actor);
  }

  return { listWorkspaces, requireWorkspace, listMembers, addMember, changeMemberRole, removeMember };
}

/** Keep requireWorkspace's permission gate and workspace identity without its queries. */
function checkResolvedWorkspace(resolved: ResolvedWorkspace, actor: WorkspaceActor, permission: WorkspacePermission) {
  if (resolved.id !== actor.workspaceId) throw new WorkspaceAccessError('not-found');
  if (permission === 'manage-members' && !resolved.canManageMembers) throw new WorkspaceAccessError('forbidden');
  if (permission === 'write-policy' && !resolved.canWritePolicy) throw new WorkspaceAccessError('forbidden');
  return resolved;
}

/**
 * The workspace for an actor: the request's already-resolved gate when the
 * caller has one, otherwise a fresh requireWorkspace. The per-statement SQL
 * predicates stay the in-query authorization either way; this only skips the
 * JavaScript pre-check.
 */
export async function authorizeWorkspace(access: ReturnType<typeof createWorkspaceAccess>,
  actor: WorkspaceActor, resolved?: ResolvedWorkspace, permission: WorkspacePermission = 'read'): Promise<ResolvedWorkspace> {
  if (!resolved) return access.requireWorkspace(actor, permission);
  return checkResolvedWorkspace(resolved, actor, permission);
}
