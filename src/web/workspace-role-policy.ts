import { invitationalRolesFor, type RoleDefinition } from '@chester-hill-solutions/auth';

export const workspaceRoleDefinitions = [
  { id: 'owner', rank: 3, invites: ['admin', 'member', 'viewer'] },
  { id: 'admin', rank: 2, invites: ['member', 'viewer'] },
  { id: 'member', rank: 1, invites: [] },
  { id: 'viewer', rank: 0, invites: [] },
] as const satisfies readonly RoleDefinition[];

export type WorkspaceRole = typeof workspaceRoleDefinitions[number]['id'];
export const workspaceRoles: readonly WorkspaceRole[] = workspaceRoleDefinitions.map(role => role.id);

export function assignableWorkspaceRoles(managerRole: WorkspaceRole) {
  const permitted = invitationalRolesFor(managerRole, workspaceRoleDefinitions);
  return workspaceRoles.filter(role => permitted.includes(role));
}
