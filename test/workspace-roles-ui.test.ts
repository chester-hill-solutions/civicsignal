import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('custom workspace roles UI contract', () => {
  const rolesSource = readFileSync(new URL('../services/home/app/routes/workspace-roles.tsx', import.meta.url), 'utf8');
  const membersSource = readFileSync(new URL('../services/home/app/routes/workspace-members.tsx', import.meta.url), 'utf8');
  const routesSource = readFileSync(new URL('../services/home/app/routes.ts', import.meta.url), 'utf8');

  it('registers the roles route inside the workspace children', () => {
    expect(routesSource).toContain("route('roles', 'routes/workspace-roles.tsx')");
    expect(routesSource.indexOf("route('roles', 'routes/workspace-roles.tsx')"))
      .toBeGreaterThan(routesSource.indexOf("route(':workspaceId'"));
  });

  it('gates the loader and action on the server-resolved roles.manage capability', () => {
    expect(rolesSource.match(/requireCapability\(actor, 'workspace\.roles\.manage'\)/gu)).toHaveLength(2);
    expect(rolesSource).toContain('createWorkspaceRoleManagement(database)');
    expect(rolesSource).toContain('listRoles(actor)');
    expect(rolesSource).toContain('listRoleCapabilities(actor, selected.id)');
    expect(rolesSource).toContain('listAudit(actor, selected?.id)');
  });

  it('passes reason and expectedVersion to createRole and setCapability and maps error statuses', () => {
    expect(rolesSource).toContain('roles.createRole(actor, { name: parsed.data.name, reason: parsed.data.reason })');
    expect(rolesSource).toContain('expectedVersion: parsed.data.expectedVersion, reason: parsed.data.reason');
    expect(rolesSource).toContain('roles.setCapability(actor,');
    expect(rolesSource).toContain('WorkspaceRoleManagementError');
    expect(rolesSource).toContain('error.status');
    expect(rolesSource).toContain('z.enum(workspaceCapabilities)');
  });

  it('renders the capability matrix with the owner capability disabled and an audit table in EN and FR', () => {
    expect(rolesSource).toContain('type="checkbox"');
    expect(rolesSource).toContain('name="allowed" value="true"');
    expect(rolesSource).toContain("capability.id === 'workspace.owner'");
    expect(rolesSource).toContain('disabled={locked}');
    expect(rolesSource).toContain('t.columns.actor');
    expect(rolesSource).toContain('t.columns.before');
    expect(rolesSource).toContain('t.columns.after');
    expect(rolesSource).toContain('Roles and capabilities');
    expect(rolesSource).toContain('Rôles et capacités');
    expect(rolesSource).toContain('Create a custom role');
    expect(rolesSource).toContain('Créer un rôle personnalisé');
    expect(rolesSource).toContain('The owner capability is reserved');
    expect(rolesSource).toContain('La capacité de propriétaire est réservée');
    expect(rolesSource).toContain('Save capability');
    expect(rolesSource).toContain('Enregistrer la capacité');
  });

  it('resolves member roles from the server list instead of the built-in enum', () => {
    expect(membersSource).not.toContain('z.enum(workspaceRoles)');
    expect(membersSource).not.toContain('assignableWorkspaceRoles');
    expect(membersSource.match(/listRoles\(actor\)/gu)?.length).toBeGreaterThanOrEqual(2);
    expect(membersSource).toContain('createWorkspaceRoleManagement(database).listRoles(actor)');
    expect(membersSource).toContain("access.hasCapability(actor, 'workspace.roles.manage')");
    expect(membersSource).toContain('role.id === submittedRole');
    expect(membersSource).toContain('const submittedRole = parsed.data.role;');
    expect(membersSource).toContain('${workspacePath}/roles');
    expect(membersSource).toContain('Manage roles and capabilities');
    expect(membersSource).toContain('Gérer les rôles et les capacités');
    expect(membersSource).toContain('workspaceRolesCopy[language][role.id] ?? role.name');
  });

  it('does not gate permissions on a client-only owner role check', () => {
    expect(rolesSource).not.toContain("role === 'owner'");
    expect(membersSource).not.toContain("role === 'owner'");
    expect(rolesSource).not.toContain("=== 'owner'");
    expect(membersSource).not.toContain("=== 'owner'");
  });
});
