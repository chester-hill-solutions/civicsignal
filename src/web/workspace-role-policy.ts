import { invitationalRolesFor, type RoleDefinition } from '@chester-hill-solutions/auth';

export const workspaceRoleDefinitions = [
  { id: 'owner', rank: 3, invites: ['admin', 'member', 'viewer'] },
  { id: 'admin', rank: 2, invites: ['member', 'viewer'] },
  { id: 'member', rank: 1, invites: [] },
  { id: 'viewer', rank: 0, invites: [] },
] as const satisfies readonly RoleDefinition[];

export type BuiltInWorkspaceRole = typeof workspaceRoleDefinitions[number]['id'];
/** CHS auth-d1 role IDs are intentionally open-ended for workspace-scoped roles. */
export type WorkspaceRole = string;
export const workspaceRoles: readonly BuiltInWorkspaceRole[] = workspaceRoleDefinitions.map(role => role.id);

export const workspaceCapabilities = [
  'workspace.read',
  'workspace.policy.write',
  'workspace.members.manage',
  'workspace.roles.manage',
  'workspace.brief.publish.internal',
  'workspace.brief.publish.external',
  'workspace.items.assign',
  'workspace.owner',
] as const;

export type WorkspaceCapability = typeof workspaceCapabilities[number];

export function assignableWorkspaceRoles(managerRole: WorkspaceRole) {
  const permitted = invitationalRolesFor(managerRole, workspaceRoleDefinitions);
  return workspaceRoles.filter(role => permitted.includes(role));
}
