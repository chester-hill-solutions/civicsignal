import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import {
  allowedWorkspaceMember, workspacePermissionPredicate, workspaceRoleAllows, workspaceRoleList, workspaceRolesFor,
} from '../src/web/workspace-permissions';

/**
 * Equivalence proof for the shared predicate builder.
 *
 * The legacy fragments are kept verbatim as the oracle: the role lists that
 * were hardcoded in policy-files.server.ts and workspace-access.server.ts, and
 * the permission subquery the manager CTE used. A refactor of an authorization
 * predicate is only safe if it is proved, not asserted.
 */

const legacyRoles = {
  'workspace.read': ['owner', 'admin', 'member', 'viewer'],
  'workspace.policy.write': ['owner', 'admin', 'member'],
  'workspace.members.manage': ['owner', 'admin'],
} as const;

const legacyManagerPermission = (feature: string) => `COALESCE((
    SELECT permission.allowed FROM workspace_feature_permission AS permission
    WHERE permission.role_id = role.id AND permission.feature_id = '${feature}'
      AND (permission.workspace_id = membership.workspace_id OR permission.workspace_id IS NULL)
    ORDER BY permission.workspace_id IS NULL LIMIT 1
  ), 0) = 1`;

const legacyPolicyFileMember = (feature: 'workspace.read' | 'workspace.policy.write') => `EXISTS (
  SELECT 1 FROM workspace_member AS member
  WHERE member.workspace_id = ?1 AND member.user_id = ?2
    AND member.role_id IN ('owner', 'admin', 'member'${feature === 'workspace.read' ? ", 'viewer'" : ''}) AND COALESCE((
    SELECT permission.allowed FROM workspace_feature_permission AS permission
    WHERE permission.feature_id = '${feature}' AND permission.role_id = member.role_id
      AND (permission.workspace_id = member.workspace_id OR permission.workspace_id IS NULL)
    ORDER BY permission.workspace_id IS NULL LIMIT 1
  ), 0) = 1
)`;

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
  DatabaseSync: new (path: string) => {
    exec(sql: string): void;
    prepare(sql: string): { all(...args: unknown[]): Record<string, unknown>[] };
  };
};

const features = Object.keys(legacyRoles) as (keyof typeof legacyRoles)[];

describe('workspace permission predicate', () => {
  it.each(features)('derives the legacy role list for %s from workspaceRoleDefinitions', feature => {
    expect(workspaceRolesFor(feature)).toEqual(legacyRoles[feature]);
    expect(workspaceRoleList(feature)).toBe(legacyRoles[feature].map(role => `'${role}'`).join(', '));
    for (const role of legacyRoles[feature]) expect(workspaceRoleAllows(role, feature)).toBe(true);
  });

  it('denies a role below the feature threshold', () => {
    expect(workspaceRoleAllows('viewer', 'workspace.read')).toBe(true);
    expect(workspaceRoleAllows('viewer', 'workspace.policy.write')).toBe(false);
    expect(workspaceRoleAllows('member', 'workspace.members.manage')).toBe(false);
  });

  it.each(['workspace.read', 'workspace.members.manage'] as const)(
    'is byte-identical to the manager CTE fragment for %s', feature => {
      expect(workspacePermissionPredicate(feature, 'role.id', 'membership.workspace_id'))
        .toBe(legacyManagerPermission(feature));
    });

  it('keeps the policy-file placeholder contract: ?1 workspace, ?2 user, nothing else', () => {
    for (const feature of ['workspace.read', 'workspace.policy.write'] as const) {
      const sql = allowedWorkspaceMember(feature);
      expect(sql.match(/\?\d+/gu)).toEqual(['?1', '?2']);
    }
  });

  it('resolves exactly like the legacy policy-file predicate against real SQLite', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE workspace_member(workspace_id TEXT, user_id TEXT, role_id TEXT);
      CREATE TABLE workspace_feature_permission(workspace_id TEXT, role_id TEXT, feature_id TEXT, allowed INTEGER);
      INSERT INTO workspace_member VALUES
        ('w1','owner','owner'), ('w1','admin','admin'), ('w1','member','member'), ('w1','viewer','viewer'),
        ('w1','outsider','admin'), ('w2','owner','owner'), ('w2','admin','admin');
      INSERT INTO workspace_feature_permission VALUES
        (NULL,'owner','workspace.read',1), (NULL,'admin','workspace.read',1),
        (NULL,'member','workspace.read',1), (NULL,'viewer','workspace.read',1),
        (NULL,'owner','workspace.policy.write',1), (NULL,'admin','workspace.policy.write',1),
        (NULL,'member','workspace.policy.write',1), (NULL,'viewer','workspace.policy.write',0),
        ('w1','admin','workspace.read',0), ('w2','admin','workspace.read',1),
        ('w1','member','workspace.policy.write',0), ('w1','viewer','workspace.policy.write',1);
    `);
    const actors = [['w1', 'owner'], ['w1', 'admin'], ['w1', 'member'], ['w1', 'viewer'], ['w1', 'outsider'],
      ['w2', 'owner'], ['w2', 'admin'], ['w2', 'member']];
    for (const feature of ['workspace.read', 'workspace.policy.write'] as const) {
      const legacy = db.prepare(`SELECT (${legacyPolicyFileMember(feature)}) AS allowed`);
      const shared = db.prepare(`SELECT (${allowedWorkspaceMember(feature)}) AS allowed`);
      for (const [workspace, user] of actors) {
        expect(shared.all(workspace, user), `${feature} for ${workspace}/${user}`)
          .toEqual(legacy.all(workspace, user));
      }
    }
  });
});
