import { workspaceRoleDefinitions, type WorkspaceRole } from './workspace-role-policy';

export type WorkspacePermissionFeature = 'workspace.read' | 'workspace.policy.write' | 'workspace.members.manage';

/**
 * The lowest role rank granted each feature. The thresholds reproduce the role
 * lists these predicates used to hardcode, now read from workspaceRoleDefinitions:
 *   workspace.read           rank >= 0 -> owner, admin, member, viewer
 *   workspace.policy.write   rank >= 1 -> owner, admin, member
 *   workspace.members.manage rank >= 2 -> owner, admin
 */
const minimumRank: Record<WorkspacePermissionFeature, number> = {
  'workspace.read': 0,
  'workspace.policy.write': 1,
  'workspace.members.manage': 2,
};

function rankOf(role: WorkspaceRole) {
  return workspaceRoleDefinitions.find(definition => definition.id === role)?.rank ?? -1;
}

/** Whether a role's rank reaches a feature's threshold. */
export function workspaceRoleAllows(role: WorkspaceRole, feature: WorkspacePermissionFeature) {
  return rankOf(role) >= minimumRank[feature];
}

/** The roles a feature is granted to, in workspaceRoleDefinitions order. */
export function workspaceRolesFor(feature: WorkspacePermissionFeature): WorkspaceRole[] {
  return workspaceRoleDefinitions.filter(role => role.rank >= minimumRank[feature]).map(role => role.id);
}

/** The same roles as a SQL list, for a role-gate clause. */
export function workspaceRoleList(feature: WorkspacePermissionFeature) {
  return workspaceRolesFor(feature).map(role => `'${role}'`).join(', ');
}

/**
 * The feature-permission lookup shared by every workspace predicate. A row for
 * the workspace wins over the global default row, and a missing row denies.
 */
export function workspacePermissionPredicate(
  feature: WorkspacePermissionFeature, roleId: string, workspaceId: string,
) {
  return `COALESCE((
    SELECT permission.allowed FROM workspace_feature_permission AS permission
    WHERE permission.role_id = ${roleId} AND permission.feature_id = '${feature}'
      AND (permission.workspace_id = ${workspaceId} OR permission.workspace_id IS NULL)
    ORDER BY permission.workspace_id IS NULL LIMIT 1
  ), 0) = 1`;
}

/**
 * Membership and capability in one predicate. The statement binds ?1 = workspaceId
 * and ?2 = userId, and callers must keep that numbering.
 */
export function allowedWorkspaceMember(feature: 'workspace.read' | 'workspace.policy.write') {
  return `EXISTS (
  SELECT 1 FROM workspace_member AS member
  WHERE member.workspace_id = ?1 AND member.user_id = ?2
    AND member.role_id IN (${workspaceRoleList(feature)}) AND ${workspacePermissionPredicate(feature, 'member.role_id', 'member.workspace_id')}
)`;
}
