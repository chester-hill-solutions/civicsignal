import { z } from 'zod';
import {
  workspaceCapabilities,
  workspaceRoles,
  type BuiltInWorkspaceRole,
  type WorkspaceCapability,
} from '../web/workspace-role-policy';
import { templateMeetsOwnerRequirements } from './rbac-template-policy';

export type WorkspaceCapabilityMatrix = Record<WorkspaceCapability, boolean>;

export interface AdminRbacTemplate {
  roleId: BuiltInWorkspaceRole;
  version: number;
  capabilities: WorkspaceCapabilityMatrix;
}

export interface AdminRbacTemplateDiff {
  featureId: WorkspaceCapability;
  from: boolean;
  to: boolean;
}

export interface AdminRbacTemplateAudit {
  id: string;
  roleId: BuiltInWorkspaceRole;
  action: 'template.changed' | 'template.rolled-back';
  actorUserId: string;
  reason: string;
  before: { roleId: BuiltInWorkspaceRole; capabilities: WorkspaceCapabilityMatrix };
  after: { roleId: BuiltInWorkspaceRole; capabilities: WorkspaceCapabilityMatrix };
  version: number;
  createdAt: number;
}

const errorStatus = {
  invalid: 400,
  forbidden: 403,
  'not-found': 404,
  conflict: 409,
  'stale-version': 409,
  unavailable: 503,
} as const;

export class AdminRbacTemplatesError extends Error {
  readonly status: typeof errorStatus[keyof typeof errorStatus];

  constructor(readonly code: keyof typeof errorStatus) {
    super(code);
    this.name = 'AdminRbacTemplatesError';
    this.status = errorStatus[code];
  }
}

const capabilityShape = Object.fromEntries(
  workspaceCapabilities.map(featureId => [featureId, z.boolean()]),
) as Record<WorkspaceCapability, z.ZodBoolean>;
const matrixSchema = z.object(capabilityShape).strict();
const roleIdSchema = z.string().trim().min(1).max(200);
const actorIdSchema = z.string().trim().min(1).max(200);
const reasonSchema = z.string().trim().min(1).max(500);
const expectedVersionSchema = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1);

type TemplateSnapshot = { roleId: BuiltInWorkspaceRole; capabilities: WorkspaceCapabilityMatrix };
type TemplateReadRow = {
  roleId: string;
  version: number;
  featureId: string;
  allowed: number | null;
  ownerGrantCount: number;
  ownerGrantRole: string | null;
};
type AuditRow = {
  id: string;
  roleId: string;
  action: 'template.changed' | 'template.rolled-back';
  actorUserId: string;
  reason: string;
  beforeJson: string;
  afterJson: string;
  version: number;
  createdAt: number;
};

function placeholders(count: number) {
  return Array.from({ length: count }, () => '?').join(', ');
}

function parseRoleId(value: unknown): BuiltInWorkspaceRole {
  const parsed = roleIdSchema.safeParse(value);
  if (!parsed.success || !workspaceRoles.includes(parsed.data as BuiltInWorkspaceRole)) {
    throw new AdminRbacTemplatesError('invalid');
  }
  return parsed.data as BuiltInWorkspaceRole;
}

function parseMatrix(value: unknown): WorkspaceCapabilityMatrix {
  const parsed = matrixSchema.safeParse(value);
  if (!parsed.success) throw new AdminRbacTemplatesError('invalid');
  return Object.fromEntries(workspaceCapabilities.map(featureId => [featureId, parsed.data[featureId]])) as WorkspaceCapabilityMatrix;
}

function emptyMatrix(): WorkspaceCapabilityMatrix {
  return Object.fromEntries(workspaceCapabilities.map(featureId => [featureId, false])) as WorkspaceCapabilityMatrix;
}

function assertSafeTemplate(roleId: BuiltInWorkspaceRole, capabilities: WorkspaceCapabilityMatrix) {
  if (!templateMeetsOwnerRequirements(roleId, capabilities)) {
    throw new AdminRbacTemplatesError('forbidden');
  }
}

function parseSnapshot(roleId: BuiltInWorkspaceRole, json: string): TemplateSnapshot {
  try {
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid snapshot');
    const record = parsed as Record<string, unknown>;
    if (record.roleId !== roleId) throw new Error('role mismatch');
    // Historical snapshots are evidence, even when their permissions are no longer safe to apply.
    return { roleId, capabilities: parseMatrix(record.capabilities) };
  } catch {
    throw new AdminRbacTemplatesError('unavailable');
  }
}

function snapshotJson(snapshot: TemplateSnapshot) {
  return JSON.stringify({
    roleId: snapshot.roleId,
    capabilities: Object.fromEntries(workspaceCapabilities.map(featureId => [featureId, snapshot.capabilities[featureId]])),
  });
}

async function readDatabase<T>(operation: Promise<T>): Promise<T> {
  return operation.catch(() => { throw new AdminRbacTemplatesError('unavailable'); });
}

export function createAdminRbacTemplates(database: D1Database, options: { now?: () => number } = {}) {
  const now = () => options.now?.() ?? Date.now();
  const roleSlots = placeholders(workspaceRoles.length);
  const featureSlots = placeholders(workspaceCapabilities.length);

  async function readTemplates(): Promise<AdminRbacTemplate[]> {
    const { results } = await readDatabase(database.prepare(`SELECT revision.role_id AS roleId,
        revision.version, feature.id AS featureId, permission.allowed,
        (SELECT COUNT(*) FROM workspace_feature_permission AS owner_permission
          WHERE owner_permission.workspace_id IS NULL AND owner_permission.feature_id = 'workspace.owner'
            AND owner_permission.allowed = 1) AS ownerGrantCount,
        (SELECT MIN(role_id) FROM workspace_feature_permission AS owner_permission
          WHERE owner_permission.workspace_id IS NULL AND owner_permission.feature_id = 'workspace.owner'
            AND owner_permission.allowed = 1) AS ownerGrantRole
      FROM admin_rbac_template_version AS revision
      JOIN workspace_role AS role ON role.id = revision.role_id AND role.workspace_id IS NULL
      CROSS JOIN workspace_feature AS feature
      LEFT JOIN workspace_feature_permission AS permission
        ON permission.workspace_id IS NULL AND permission.role_id = revision.role_id AND permission.feature_id = feature.id
      WHERE revision.role_id IN (${roleSlots}) AND feature.workspace_id IS NULL AND feature.id IN (${featureSlots})`)
      .bind(...workspaceRoles, ...workspaceCapabilities).all<TemplateReadRow>());

    if (results.length !== workspaceRoles.length * workspaceCapabilities.length) {
      throw new AdminRbacTemplatesError('unavailable');
    }
    if (workspaceRoles.some(roleId => !results.some(row => row.roleId === roleId
      && Number.isSafeInteger(row.version) && row.version >= 1))) {
      throw new AdminRbacTemplatesError('unavailable');
    }

    const ownerInvariant = results[0];
    if (ownerInvariant?.ownerGrantCount !== 1 || ownerInvariant.ownerGrantRole !== 'owner') {
      throw new AdminRbacTemplatesError('unavailable');
    }

    const matrixByRole = new Map<BuiltInWorkspaceRole, WorkspaceCapabilityMatrix>();
    for (const roleId of workspaceRoles) matrixByRole.set(roleId, emptyMatrix());
    for (const row of results) {
      if (row.allowed !== null && row.allowed !== 0 && row.allowed !== 1) throw new AdminRbacTemplatesError('unavailable');
      const matrix = matrixByRole.get(row.roleId as BuiltInWorkspaceRole);
      if (!matrix || !workspaceCapabilities.includes(row.featureId as WorkspaceCapability)) {
        throw new AdminRbacTemplatesError('unavailable');
      }
      matrix[row.featureId as WorkspaceCapability] = row.allowed === 1;
    }

    // The authority check above protects owner identity. Legacy recovery settings remain readable for repair.
    return workspaceRoles.map(roleId => ({
      roleId, version: results.find(row => row.roleId === roleId)!.version, capabilities: matrixByRole.get(roleId)!,
    }));
  }

  async function readTemplate(roleId: BuiltInWorkspaceRole) {
    const template = (await readTemplates()).find(row => row.roleId === roleId);
    if (!template) throw new AdminRbacTemplatesError('unavailable');
    return template;
  }

  async function actorIsAssignedToRole(actorId: string, roleId: BuiltInWorkspaceRole) {
    const row = await readDatabase(database.prepare(`SELECT 1 AS assigned FROM workspace_member
      WHERE user_id = ? AND role_id = ? LIMIT 1`).bind(actorId, roleId).first<{ assigned: number }>());
    return row !== null;
  }

  async function validateWriteMetadata(actorId: unknown, reason: unknown, expectedVersion: unknown) {
    const parsedActor = actorIdSchema.safeParse(actorId);
    const parsedReason = reasonSchema.safeParse(reason);
    const parsedVersion = expectedVersionSchema.safeParse(expectedVersion);
    if (!parsedActor.success || !parsedReason.success || !parsedVersion.success) {
      throw new AdminRbacTemplatesError('invalid');
    }
    return {
      actorId: parsedActor.data,
      reason: parsedReason.data,
      expectedVersion: parsedVersion.data,
    };
  }

  async function commitTemplate(
    actorId: string,
    reason: string,
    action: AdminRbacTemplateAudit['action'],
    current: AdminRbacTemplate,
    nextCapabilities: WorkspaceCapabilityMatrix,
  ) {
    const nextVersion = current.version + 1;
    const operationId = crypto.randomUUID();
    const auditId = crypto.randomUUID();
    const beforeJson = snapshotJson({ roleId: current.roleId, capabilities: current.capabilities });
    const afterJson = snapshotJson({ roleId: current.roleId, capabilities: nextCapabilities });
    const at = now();
    const statements = [database.prepare(`UPDATE admin_rbac_template_version
      SET version = version + 1, operation_id = ?
      WHERE role_id = ? AND version = ?
        AND NOT EXISTS (SELECT 1 FROM workspace_member WHERE user_id = ? AND role_id = ?)
        AND NOT EXISTS (
          SELECT 1 FROM json_each(?, '$.capabilities') AS previous
          LEFT JOIN workspace_feature_permission AS permission
            ON permission.workspace_id IS NULL AND permission.role_id = ? AND permission.feature_id = previous.key
          WHERE COALESCE(permission.allowed, 0) <> previous.value
        )`)
      .bind(operationId, current.roleId, current.version, actorId, current.roleId, beforeJson, current.roleId)];

    for (const featureId of workspaceCapabilities) {
      statements.push(database.prepare(`INSERT INTO workspace_feature_permission
          (id, workspace_id, role_id, feature_id, allowed)
        SELECT ?, NULL, ?, ?, ?
        WHERE EXISTS (SELECT 1 FROM admin_rbac_template_version
          WHERE role_id = ? AND version = ? AND operation_id = ?)
        ON CONFLICT(role_id, feature_id) WHERE workspace_id IS NULL
        DO UPDATE SET allowed = excluded.allowed
        WHERE workspace_feature_permission.allowed <> excluded.allowed`)
        .bind(crypto.randomUUID(), current.roleId, featureId, Number(nextCapabilities[featureId]),
          current.roleId, nextVersion, operationId));
    }

    statements.push(database.prepare(`INSERT INTO admin_rbac_template_audit
        (id, role_id, action, actor_user_id, reason, before_json, after_json, version, operation_id, created_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM admin_rbac_template_version
        WHERE role_id = ? AND version = ? AND operation_id = ?)`)
      .bind(auditId, current.roleId, action, actorId, reason, beforeJson, afterJson, nextVersion, operationId, at,
        current.roleId, nextVersion, operationId));

    statements.push(database.prepare(`SELECT CASE WHEN
        EXISTS (SELECT 1 FROM admin_rbac_template_audit
          WHERE id = ? AND role_id = ? AND version = ? AND operation_id = ?)
        AND (SELECT COUNT(*) FROM workspace_feature_permission
          WHERE workspace_id IS NULL AND role_id = ? AND feature_id IN (${featureSlots})) = ?
        AND NOT EXISTS (
          SELECT 1 FROM json_each(?, '$.capabilities') AS expected
          LEFT JOIN workspace_feature_permission AS permission
            ON permission.workspace_id IS NULL AND permission.role_id = ? AND permission.feature_id = expected.key
          WHERE permission.allowed IS NULL OR permission.allowed <> expected.value
        )
      THEN 1 ELSE abs(-9223372036854775808) END`)
      .bind(auditId, current.roleId, nextVersion, operationId, current.roleId,
        ...workspaceCapabilities, workspaceCapabilities.length, afterJson, current.roleId));

    try {
      // D1 batch is atomic; the final assertion aborts and rolls back a stale CAS
      // or any incomplete permission/audit write.
      await database.batch(statements);
    } catch {
      const latest = await readTemplate(current.roleId);
      if (latest.version !== current.version) throw new AdminRbacTemplatesError('stale-version');
      if (await actorIsAssignedToRole(actorId, current.roleId)) throw new AdminRbacTemplatesError('forbidden');
      throw new AdminRbacTemplatesError('conflict');
    }

    return { roleId: current.roleId, version: nextVersion, changed: true as const };
  }

  async function listTemplates(): Promise<AdminRbacTemplate[]> {
    return readTemplates();
  }

  async function preview(roleValue: unknown, candidate: unknown) {
    const roleId = parseRoleId(roleValue);
    const capabilities = parseMatrix(candidate);
    assertSafeTemplate(roleId, capabilities);
    const current = await readTemplate(roleId);
    const diff: AdminRbacTemplateDiff[] = workspaceCapabilities.flatMap(featureId =>
      current.capabilities[featureId] === capabilities[featureId] ? [] : [{
        featureId,
        from: current.capabilities[featureId],
        to: capabilities[featureId],
      }]);
    return {
      roleId,
      version: current.version,
      current: current.capabilities,
      candidate: capabilities,
      diff,
      changed: diff.length > 0,
    };
  }

  async function apply(
    actorIdValue: unknown,
    roleValue: unknown,
    candidate: unknown,
    opts: { expectedVersion: number; reason: string },
  ) {
    const roleId = parseRoleId(roleValue);
    const capabilities = parseMatrix(candidate);
    assertSafeTemplate(roleId, capabilities);
    const metadata = await validateWriteMetadata(actorIdValue, opts?.reason, opts?.expectedVersion);
    const current = await readTemplate(roleId);
    if (current.version !== metadata.expectedVersion) throw new AdminRbacTemplatesError('stale-version');
    if (await actorIsAssignedToRole(metadata.actorId, roleId)) throw new AdminRbacTemplatesError('forbidden');
    if (workspaceCapabilities.every(featureId => current.capabilities[featureId] === capabilities[featureId])) {
      return { roleId, version: current.version, changed: false as const };
    }
    return commitTemplate(metadata.actorId, metadata.reason, 'template.changed', current, capabilities);
  }

  async function rollback(
    actorIdValue: unknown,
    roleValue: unknown,
    opts: { toVersion: number; expectedVersion: number; reason: string },
  ) {
    const roleId = parseRoleId(roleValue);
    const metadata = await validateWriteMetadata(actorIdValue, opts?.reason, opts?.expectedVersion);
    const targetVersion = Number.isSafeInteger(opts?.toVersion) ? opts.toVersion : 0;
    if (targetVersion < 1) throw new AdminRbacTemplatesError('invalid');
    const current = await readTemplate(roleId);
    if (current.version !== metadata.expectedVersion) throw new AdminRbacTemplatesError('stale-version');
    if (targetVersion >= current.version) throw new AdminRbacTemplatesError('invalid');
    if (await actorIsAssignedToRole(metadata.actorId, roleId)) throw new AdminRbacTemplatesError('forbidden');

    const row = targetVersion === 1
      ? await readDatabase(database.prepare(`SELECT before_json AS snapshot FROM admin_rbac_template_audit
          WHERE role_id = ? AND version = 2 ORDER BY id LIMIT 1`)
        .bind(roleId).first<{ snapshot: string }>() )
      : await readDatabase(database.prepare(`SELECT after_json AS snapshot FROM admin_rbac_template_audit
          WHERE role_id = ? AND version = ?`)
        .bind(roleId, targetVersion).first<{ snapshot: string }>());
    if (!row) throw new AdminRbacTemplatesError('not-found');
    const target = parseSnapshot(roleId, row.snapshot);
    assertSafeTemplate(roleId, target.capabilities);
    if (workspaceCapabilities.every(featureId => current.capabilities[featureId] === target.capabilities[featureId])) {
      return { roleId, version: current.version, changed: false as const };
    }
    return commitTemplate(metadata.actorId, metadata.reason, 'template.rolled-back', current, target.capabilities);
  }

  async function listAudit(roleValue?: unknown): Promise<AdminRbacTemplateAudit[]> {
    const roleId = roleValue === undefined ? undefined : parseRoleId(roleValue);
    const query = `SELECT id, role_id AS roleId, action, actor_user_id AS actorUserId, reason,
        before_json AS beforeJson, after_json AS afterJson, version, created_at AS createdAt
      FROM admin_rbac_template_audit ${roleId ? 'WHERE role_id = ?' : ''}
      ORDER BY version DESC, created_at DESC, id DESC LIMIT 200`;
    const result = await readDatabase(database.prepare(query).bind(...(roleId ? [roleId] : [])).all<AuditRow>());
    return result.results.map(row => {
      const parsedRole = parseRoleId(row.roleId);
      return {
        id: row.id,
        roleId: parsedRole,
        action: row.action,
        actorUserId: row.actorUserId,
        reason: row.reason,
        before: parseSnapshot(parsedRole, row.beforeJson),
        after: parseSnapshot(parsedRole, row.afterJson),
        version: row.version,
        createdAt: row.createdAt,
      };
    });
  }

  return { listTemplates, preview, apply, rollback, listAudit };
}
