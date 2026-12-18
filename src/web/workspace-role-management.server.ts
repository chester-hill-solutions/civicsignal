import { z } from 'zod';
import { createWorkspaceAccess } from './workspace-access.server';
import { workspaceCapabilities, type WorkspaceCapability } from './workspace-role-policy';

type Actor = { workspaceId: string; userId: string };
type RoleRow = { id: string; name: string; workspaceId: string | null; rank: number; version: number };
type RoleSnapshot = { roleId: string; name: string; workspaceId: string; version: number; capabilities: Record<string, boolean> };
type AuditRow = {
  id: string; roleId: string; actorUserId: string; action: 'role.created' | 'capability.changed'; reason: string;
  beforeJson: string | null; afterJson: string; version: number; createdAt: number;
};

const errorStatus = { invalid: 400, forbidden: 403, 'not-found': 404, conflict: 409, 'stale-version': 409, unavailable: 503 } as const;

export class WorkspaceRoleManagementError extends Error {
  readonly status: typeof errorStatus[keyof typeof errorStatus];

  constructor(readonly code: keyof typeof errorStatus) {
    super(code);
    this.name = 'WorkspaceRoleManagementError';
    this.status = errorStatus[code];
  }
}

const roleName = z.string().trim().min(1).max(80);
const reason = z.string().trim().min(1).max(500);
const featureIdSchema = z.enum(workspaceCapabilities);
const createRoleInput = z.object({ name: roleName, reason });
const setCapabilityInput = z.object({
  roleId: z.string().trim().min(1).max(200), featureId: featureIdSchema,
  allowed: z.boolean(), expectedVersion: z.number().int().min(1), reason,
});
const customRoleNamesReserved = new Set(['owner', 'admin', 'member', 'viewer']);

function capabilitySql(roleExpression: string, workspaceExpression: string, featureExpression: string) {
  return `COALESCE((
    SELECT permission.allowed FROM workspace_feature_permission AS permission
    WHERE permission.role_id = ${roleExpression} AND permission.feature_id = ${featureExpression}
      AND (permission.workspace_id = ${workspaceExpression} OR permission.workspace_id IS NULL)
    ORDER BY permission.workspace_id IS NULL LIMIT 1
  ), 0) = 1`;
}

function actorCanManageSql(grantFeature?: WorkspaceCapability) {
  return `EXISTS (
    SELECT 1 FROM workspace_member AS actor_member
    JOIN workspace_role AS actor_role ON actor_role.id = actor_member.role_id
    WHERE actor_member.workspace_id = ?1 AND actor_member.user_id = ?2
      AND ${capabilitySql('actor_role.id', 'actor_member.workspace_id', "'workspace.read'")}
      AND ${capabilitySql('actor_role.id', 'actor_member.workspace_id', "'workspace.roles.manage'")}
      ${grantFeature ? `AND ${capabilitySql('actor_role.id', 'actor_member.workspace_id', `'${grantFeature}'`)}` : ''}
  )`;
}

function parseAudit(row: AuditRow) {
  return {
    id: row.id, roleId: row.roleId, actorUserId: row.actorUserId, action: row.action,
    reason: row.reason, before: row.beforeJson === null ? null : JSON.parse(row.beforeJson) as unknown,
    after: JSON.parse(row.afterJson) as unknown, version: row.version, createdAt: row.createdAt,
  };
}

async function readDatabase<T>(operation: Promise<T>): Promise<T> {
  return operation.catch(() => { throw new WorkspaceRoleManagementError('unavailable'); });
}

export function createWorkspaceRoleManagement(database: D1Database, options: { now?: () => number } = {}) {
  const access = createWorkspaceAccess(database);
  const now = () => options.now?.() ?? Date.now();

  async function listRoles(actor: Actor): Promise<RoleRow[]> {
    await access.requireWorkspace(actor);
    const { results } = await readDatabase(database.prepare(`SELECT id, name, workspace_id AS workspaceId, rank, version
      FROM workspace_role WHERE workspace_id IS NULL OR workspace_id = ? ORDER BY workspace_id IS NULL, rank DESC, name COLLATE NOCASE`)
      .bind(actor.workspaceId).all<RoleRow>());
    return results;
  }

  async function listRoleCapabilities(actor: Actor, roleId: string) {
    await access.requireWorkspace(actor);
    const role = await readDatabase(database.prepare(`SELECT id FROM workspace_role
      WHERE id = ? AND (workspace_id IS NULL OR workspace_id = ?)`).bind(roleId, actor.workspaceId).first<{ id: string }>());
    if (!role) throw new WorkspaceRoleManagementError('not-found');
    const { results } = await readDatabase(database.prepare(`SELECT feature.id AS id, feature.name,
        ${capabilitySql('?', '?', 'feature.id')} AS allowed
      FROM workspace_feature AS feature
      WHERE feature.workspace_id IS NULL OR feature.workspace_id = ?
      ORDER BY feature.id`)
      .bind(roleId, actor.workspaceId, actor.workspaceId).all<{ id: string; name: string; allowed: boolean }>());
    return results.map(row => ({ ...row, allowed: Boolean(row.allowed) }));
  }

  async function listAudit(actor: Actor, roleId?: string) {
    await access.requireCapability(actor, 'workspace.roles.manage');
    const { results } = await readDatabase(database.prepare(`SELECT id, role_id AS roleId, actor_user_id AS actorUserId,
        action, reason, before_json AS beforeJson, after_json AS afterJson, version, created_at AS createdAt
      FROM workspace_role_audit WHERE workspace_id = ?1 ${roleId ? 'AND role_id = ?2' : ''}
      ORDER BY created_at DESC, id`)
      .bind(...(roleId ? [actor.workspaceId, roleId] : [actor.workspaceId]))
      .all<AuditRow>());
    return results.map(parseAudit);
  }

  async function createRole(actor: Actor, input: unknown): Promise<RoleSnapshot> {
    await access.requireCapability(actor, 'workspace.roles.manage');
    const parsed = createRoleInput.safeParse(input);
    if (!parsed.success || customRoleNamesReserved.has(parsed.data.name.toLocaleLowerCase('en'))) {
      throw new WorkspaceRoleManagementError('invalid');
    }
    const { name, reason: auditReason } = parsed.data;

    const id = crypto.randomUUID();
    const auditId = crypto.randomUUID();
    const at = now();
    const snapshot: RoleSnapshot = {
      roleId: id, name, workspaceId: actor.workspaceId, version: 1,
      capabilities: { 'workspace.read': true },
    };
    const afterJson = JSON.stringify(snapshot);
    const results = await readDatabase(database.batch([
      database.prepare(`INSERT INTO workspace_role(id, name, workspace_id, rank, version)
        SELECT ?3, ?4, ?1, 0, 1
        WHERE ${actorCanManageSql()}
          AND NOT EXISTS (SELECT 1 FROM workspace_role WHERE workspace_id = ?1 AND lower(name) = lower(?4))`)
        .bind(actor.workspaceId, actor.userId, id, name),
      database.prepare(`INSERT INTO workspace_feature_permission(id, workspace_id, role_id, feature_id, allowed)
        SELECT ?3, ?1, ?4, 'workspace.read', 1
        WHERE EXISTS (SELECT 1 FROM workspace_role WHERE id = ?4 AND workspace_id = ?1)
          AND ${actorCanManageSql()}`)
        .bind(actor.workspaceId, actor.userId, crypto.randomUUID(), id),
      database.prepare(`INSERT INTO workspace_role_audit(
          id, workspace_id, role_id, actor_user_id, action, reason, before_json, after_json, version, created_at)
        SELECT ?3, ?1, ?4, ?2, 'role.created', ?5, NULL, ?6, 1, ?7
        WHERE EXISTS (SELECT 1 FROM workspace_role WHERE id = ?4 AND workspace_id = ?1)
          AND EXISTS (SELECT 1 FROM workspace_feature_permission
            WHERE workspace_id = ?1 AND role_id = ?4 AND feature_id = 'workspace.read' AND allowed = 1)
          AND ${actorCanManageSql()}`)
        .bind(actor.workspaceId, actor.userId, auditId, id, auditReason, afterJson, at),
    ]));
    if (results[0]?.meta.changes === 1 && results[1]?.meta.changes === 1 && results[2]?.meta.changes === 1) return snapshot;

    await access.requireCapability(actor, 'workspace.roles.manage');
    const collision = await readDatabase(database.prepare(`SELECT id FROM workspace_role
      WHERE workspace_id = ? AND lower(name) = lower(?)`).bind(actor.workspaceId, name).first<{ id: string }>());
    if (collision) throw new WorkspaceRoleManagementError('conflict');
    throw new WorkspaceRoleManagementError('unavailable');
  }

  async function setCapability(actor: Actor, input: unknown) {
    await access.requireCapability(actor, 'workspace.roles.manage');
    const parsed = setCapabilityInput.safeParse(input);
    if (!parsed.success) throw new WorkspaceRoleManagementError('invalid');
    const values = parsed.data;
    if (values.featureId === 'workspace.owner' && values.allowed) throw new WorkspaceRoleManagementError('forbidden');
    if (values.allowed && !await access.hasCapability(actor, values.featureId)) throw new WorkspaceRoleManagementError('forbidden');

    const current = await readDatabase(database.prepare(`SELECT role.version AS version,
        (SELECT permission.allowed FROM workspace_feature_permission AS permission
          WHERE permission.workspace_id = ?1 AND permission.role_id = role.id AND permission.feature_id = ?4) AS explicitAllowed,
        EXISTS (SELECT 1 FROM workspace_member AS member WHERE member.workspace_id = ?1
          AND member.user_id = ?2 AND member.role_id = role.id) AS actorAssigned
      FROM workspace_role AS role WHERE role.id = ?3 AND role.workspace_id = ?1`)
      .bind(actor.workspaceId, actor.userId, values.roleId, values.featureId)
      .first<{ version: number; explicitAllowed: number | null; actorAssigned: boolean }>());
    if (!current) throw new WorkspaceRoleManagementError('not-found');
    if (current.version !== values.expectedVersion) throw new WorkspaceRoleManagementError('stale-version');
    if (current.actorAssigned) throw new WorkspaceRoleManagementError('forbidden');
    if (current.explicitAllowed === Number(values.allowed)) {
      return { roleId: values.roleId, featureId: values.featureId, allowed: values.allowed, version: current.version, changed: false };
    }

    const before = {
      roleId: values.roleId, featureId: values.featureId, workspaceId: actor.workspaceId,
      explicitAllowed: current.explicitAllowed, allowed: current.explicitAllowed === 1,
    };
    const after = {
      roleId: values.roleId, featureId: values.featureId, workspaceId: actor.workspaceId,
      explicitAllowed: Number(values.allowed), allowed: values.allowed,
    };
    const beforeJson = JSON.stringify(before);
    const afterJson = JSON.stringify(after);
    const auditId = crypto.randomUUID();
    const permissionId = crypto.randomUUID();
    const grantSql = values.allowed ? actorCanManageSql(values.featureId) : actorCanManageSql();
    const results = await readDatabase(database.batch([
      database.prepare(`UPDATE workspace_role AS target SET version = target.version + 1
        WHERE target.id = ?3 AND target.workspace_id = ?1 AND target.version = ?4
          AND NOT EXISTS (SELECT 1 FROM workspace_member WHERE workspace_id = ?1 AND user_id = ?2 AND role_id = target.id)
          AND COALESCE((SELECT allowed FROM workspace_feature_permission
          WHERE workspace_id = ?1 AND role_id = target.id AND feature_id = ?5), -1) = ?6
          AND ?7 <> ?8 AND ${grantSql}`)
        .bind(actor.workspaceId, actor.userId, values.roleId, values.expectedVersion, values.featureId,
          current.explicitAllowed ?? -1, Number(values.allowed), current.explicitAllowed ?? -1),
      database.prepare(`INSERT INTO workspace_feature_permission(id, workspace_id, role_id, feature_id, allowed)
        SELECT ?9, ?1, target.id, ?5, ?7 FROM workspace_role AS target
        WHERE target.id = ?3 AND target.workspace_id = ?1 AND target.version = ?4 + 1
          AND NOT EXISTS (SELECT 1 FROM workspace_member WHERE workspace_id = ?1 AND user_id = ?2 AND role_id = target.id)
          AND ${grantSql}
        ON CONFLICT(workspace_id, role_id, feature_id) DO UPDATE SET allowed = excluded.allowed
        WHERE workspace_feature_permission.allowed <> excluded.allowed`)
        .bind(actor.workspaceId, actor.userId, values.roleId, values.expectedVersion, values.featureId,
          current.explicitAllowed ?? -1, Number(values.allowed), current.explicitAllowed ?? -1, permissionId),
      database.prepare(`INSERT INTO workspace_role_audit(
          id, workspace_id, role_id, actor_user_id, action, reason, before_json, after_json, version, created_at)
        SELECT ?9, ?1, target.id, ?2, 'capability.changed', ?10, ?11, ?12, ?4 + 1, ?13
        FROM workspace_role AS target
        WHERE target.id = ?3 AND target.workspace_id = ?1 AND target.version = ?4 + 1
          AND EXISTS (SELECT 1 FROM workspace_feature_permission
            WHERE workspace_id = ?1 AND role_id = target.id AND feature_id = ?5 AND allowed = ?7)
          AND ${grantSql}`)
        .bind(actor.workspaceId, actor.userId, values.roleId, values.expectedVersion, values.featureId,
          current.explicitAllowed ?? -1, Number(values.allowed), current.explicitAllowed ?? -1, auditId,
          values.reason, beforeJson, afterJson, now()),
    ]));

    if (results[0]?.meta.changes === 1 && results[1]?.meta.changes === 1 && results[2]?.meta.changes === 1) {
      return { roleId: values.roleId, featureId: values.featureId, allowed: values.allowed, version: values.expectedVersion + 1, changed: true };
    }

    await access.requireCapability(actor, 'workspace.roles.manage');
    const latest = await readDatabase(database.prepare('SELECT version FROM workspace_role WHERE id = ? AND workspace_id = ?')
      .bind(values.roleId, actor.workspaceId).first<{ version: number }>());
    if (!latest) throw new WorkspaceRoleManagementError('not-found');
    if (latest.version !== values.expectedVersion) throw new WorkspaceRoleManagementError('stale-version');
    if (values.allowed && !await access.hasCapability(actor, values.featureId)) throw new WorkspaceRoleManagementError('forbidden');
    throw new WorkspaceRoleManagementError('forbidden');
  }

  return { listRoles, listRoleCapabilities, listAudit, createRole, setCapability };
}
