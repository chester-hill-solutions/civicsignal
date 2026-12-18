import { workspaceCapabilities, type BuiltInWorkspaceRole, type WorkspaceCapability } from '../web/workspace-role-policy';

// Owners must be able to enter a workspace and recover its member and role mappings.
const ownerRecoveryCapabilities: ReadonlySet<WorkspaceCapability> = new Set([
  'workspace.read',
  'workspace.members.manage',
  'workspace.roles.manage',
]);

export function lockedTemplateCapability(roleId: BuiltInWorkspaceRole, capability: WorkspaceCapability): boolean | undefined {
  if (capability === 'workspace.owner') return roleId === 'owner';
  if (roleId === 'owner' && ownerRecoveryCapabilities.has(capability)) return true;
}

export function templateMeetsOwnerRequirements(roleId: BuiltInWorkspaceRole, capabilities: Readonly<Record<WorkspaceCapability, boolean>>) {
  return workspaceCapabilities.every(capability => {
    const required = lockedTemplateCapability(roleId, capability);
    return required === undefined || capabilities[capability] === required;
  });
}
