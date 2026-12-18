import { allowedPolicyFileMember, createPolicyFiles, PolicyFileError } from './policy-files.server';
import { authorizeWorkspace, createWorkspaceAccess, type ResolvedWorkspace } from './workspace-access.server';
import {
  allowedWorkspaceMember,
  workspacePermissionPredicate,
  workspaceRoleList,
} from './workspace-permissions';

/**
 * Shared, per-event workflow state for policy-file events: assignment, optional
 * backup, optional due date, resolution outcome and reopen. State is derived
 * from append-only rows; it is independent of personal read receipts and never
 * rewrites events, revisions or prior workflow history.
 */

export type PolicyWorkflowAction = 'assign' | 'resolve' | 'reopen';
export type PolicyWorkflowMember = { userId: string; name: string };
export type PolicyWorkflowPerson = { userId: string; name: string; eligible: boolean };
export type PolicyWorkflowHistoryEntry = {
  sequence: number; action: PolicyWorkflowAction; actor: PolicyWorkflowMember; createdAt: string;
  assignee: PolicyWorkflowPerson | null; backup: PolicyWorkflowPerson | null;
  dueDate: string | null; outcome: string | null;
};
export type PolicyEventWorkflowState = {
  eventId: string; position: number; status: 'open' | 'resolved';
  assignee: PolicyWorkflowPerson | null; backup: PolicyWorkflowPerson | null; dueDate: string | null;
  resolved: { outcome: string; actor: PolicyWorkflowMember; createdAt: string } | null;
  history: PolicyWorkflowHistoryEntry[]; historyTruncated: boolean;
};
export type PolicyWorkflowReadResult = { available: boolean; states: Record<string, PolicyEventWorkflowState> };
export type PolicyWorkflowRef = { fileId: string; eventId: string; position: number };

type WorkspaceActor = { workspaceId: string; userId: string };
type WorkflowFileActor = WorkspaceActor & { fileId: string };

const MAX_REFS = 100;
const MAX_HISTORY = 20;
const MAX_MEMBERS = 200;
const MAX_ID = 200;
const MAX_PERSON = 160;
const MAX_OUTCOME = 1000;
const FORMER_USER = 'Former user';

export function policyEventWorkflowKey(fileId: string, position: number): string {
  return `${fileId}:${position}`;
}

function validId(value: unknown, max = MAX_ID): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
    && value === value.trim() && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}

function validPosition(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function invalid(): never {
  throw new PolicyFileError('invalid');
}

function parseAction(value: unknown): PolicyWorkflowAction | null {
  if (value === null || value === undefined) return null;
  if (value === 'assign' || value === 'resolve' || value === 'reopen') return value;
  throw new Error('Stored policy-file event workflow has an unsupported action.');
}

function errorText(error: unknown): string {
  if (error instanceof Error) {
    const cause = error.cause instanceof Error ? error.cause.message : '';
    return `${error.message} ${cause}`;
  }
  return String(error);
}

function isMissingWorkflowTable(error: unknown): boolean {
  const message = errorText(error);
  return /no such table/iu.test(message) && message.includes('policy_file_event_workflow');
}

function eligibleReaderSql(userExpression: string, workspaceExpression: string) {
  return `EXISTS (
    SELECT 1 FROM workspace_member AS eligible
    WHERE eligible.workspace_id = ${workspaceExpression} AND eligible.user_id = ${userExpression}
      AND eligible.role_id IN (${workspaceRoleList('workspace.read')})
      AND ${workspacePermissionPredicate('workspace.read', 'eligible.role_id', 'eligible.workspace_id')}
  )`;
}

const displayName = (alias: string) =>
  `COALESCE(NULLIF(trim(${alias}.name), ''), NULLIF(trim(${alias}.email), ''), '${FORMER_USER}')`;

const workflowReadQuery = `WITH refs AS (
  SELECT DISTINCT json_extract(value, '$.fileId') AS fileId,
    CAST(json_extract(value, '$.position') AS INTEGER) AS position,
    json_extract(value, '$.eventId') AS eventId
  FROM json_each(?3)
), matched AS (
  SELECT event.file_id AS fileId, event.position AS position, event.event_id AS eventId
  FROM refs AS ref
  JOIN policy_file_event AS event
    ON event.workspace_id = ?1 AND event.file_id = ref.fileId
    AND event.position = ref.position AND event.event_id = ref.eventId
  JOIN policy_file AS file
    ON file.workspace_id = event.workspace_id AND file.id = event.file_id
  WHERE ${allowedPolicyFileMember('workspace.read')}
), ranked AS (
  SELECT matched.fileId AS fileId, matched.position AS position, matched.eventId AS eventId,
    workflow.sequence AS sequence, workflow.action AS action,
    workflow.assignee_user_id AS assigneeUserId, workflow.backup_user_id AS backupUserId,
    workflow.due_date AS dueDate, workflow.outcome AS outcome,
    workflow.actor_user_id AS actorUserId, workflow.created_at AS createdAt,
    ROW_NUMBER() OVER (
      PARTITION BY matched.fileId, matched.position ORDER BY workflow.sequence DESC
    ) AS rowRank
  FROM matched
  LEFT JOIN policy_file_event_workflow AS workflow
    ON workflow.workspace_id = ?1 AND workflow.file_id = matched.fileId
    AND workflow.position = matched.position AND workflow.event_id = matched.eventId
)
SELECT ranked.fileId AS fileId, ranked.position AS position, ranked.eventId AS eventId,
  ranked.sequence AS sequence, ranked.action AS action,
  ranked.assigneeUserId AS assigneeUserId, ranked.backupUserId AS backupUserId,
  ranked.dueDate AS dueDate, ranked.outcome AS outcome,
  ranked.actorUserId AS actorUserId, ranked.createdAt AS createdAt,
  ranked.rowRank AS rowRank,
  ${displayName('actor_user')} AS actorName,
  ${displayName('assignee_user')} AS assigneeName,
  ${displayName('backup_user')} AS backupName,
  CASE WHEN ranked.assigneeUserId IS NULL THEN NULL
    WHEN ${eligibleReaderSql('ranked.assigneeUserId', '?1')} THEN 1 ELSE 0 END AS assigneeEligible,
  CASE WHEN ranked.backupUserId IS NULL THEN NULL
    WHEN ${eligibleReaderSql('ranked.backupUserId', '?1')} THEN 1 ELSE 0 END AS backupEligible
FROM ranked
LEFT JOIN user AS actor_user ON actor_user.id = ranked.actorUserId
LEFT JOIN user AS assignee_user ON assignee_user.id = ranked.assigneeUserId
LEFT JOIN user AS backup_user ON backup_user.id = ranked.backupUserId
WHERE ranked.rowRank <= ?4
  OR ranked.sequence = (
    SELECT MAX(assign.sequence) FROM policy_file_event_workflow AS assign
    WHERE assign.workspace_id = ?1 AND assign.file_id = ranked.fileId
      AND assign.position = ranked.position AND assign.event_id = ranked.eventId
      AND assign.action = 'assign'
  )
ORDER BY ranked.fileId, ranked.position, ranked.sequence DESC`;

type WorkflowRow = {
  fileId: string; position: number; eventId: string;
  sequence: number | null; action: string | null;
  assigneeUserId: string | null; backupUserId: string | null; dueDate: string | null;
  outcome: string | null; actorUserId: string | null; createdAt: string | null;
  actorName: string | null; assigneeName: string | null; backupName: string | null;
  assigneeEligible: number | null; backupEligible: number | null; rowRank: number;
};

function person(row: WorkflowRow, field: 'assignee' | 'backup'): PolicyWorkflowPerson | null {
  const userId = field === 'assignee' ? row.assigneeUserId : row.backupUserId;
  if (!userId) return null;
  const name = field === 'assignee' ? row.assigneeName : row.backupName;
  const eligible = field === 'assignee' ? row.assigneeEligible : row.backupEligible;
  return { userId, name: name ?? FORMER_USER, eligible: Number(eligible) === 1 };
}

function validateRefs(refs: readonly PolicyWorkflowRef[]): PolicyWorkflowRef[] {
  if (!Array.isArray(refs) || refs.length > MAX_REFS) invalid();
  const seen = new Set<string>();
  const validated: PolicyWorkflowRef[] = [];
  for (const ref of refs) {
    if (!ref || typeof ref !== 'object') invalid();
    if (!validId(ref.fileId) || !validId(ref.eventId) || !validPosition(ref.position)) invalid();
    const key = `${ref.fileId}\u0000${ref.position}\u0000${ref.eventId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    validated.push({ fileId: ref.fileId, eventId: ref.eventId, position: ref.position });
  }
  return validated;
}

async function workflowTableAvailable(database: D1Database): Promise<boolean> {
  try {
    await database.prepare('SELECT 1 FROM policy_file_event_workflow LIMIT 1').first();
    return true;
  } catch (error) {
    if (isMissingWorkflowTable(error)) return false;
    throw error;
  }
}

function groupWorkflowRows(rows: readonly WorkflowRow[]) {
  const grouped = new Map<string, WorkflowRow[]>();
  for (const row of rows) {
    const key = policyEventWorkflowKey(row.fileId, Number(row.position));
    const group = grouped.get(key);
    if (group) group.push(row);
    else grouped.set(key, [row]);
  }
  return grouped;
}

function workflowHistoryEntry(row: WorkflowRow): PolicyWorkflowHistoryEntry {
  const action = parseAction(row.action);
  if (action === null) throw new Error('Stored policy-file event workflow row has no action.');
  return {
    sequence: Number(row.sequence),
    action,
    actor: { userId: row.actorUserId ?? '', name: row.actorName ?? FORMER_USER },
    createdAt: row.createdAt ?? '',
    assignee: action === 'assign' ? person(row, 'assignee') : null,
    backup: action === 'assign' ? person(row, 'backup') : null,
    dueDate: action === 'assign' ? row.dueDate : null,
    outcome: action === 'resolve' ? row.outcome : null,
  };
}

function workflowStateFromRows(rows: readonly WorkflowRow[]): PolicyEventWorkflowState {
  const first = rows[0];
  if (!first) throw new Error('Workflow rows are missing for a matched event.');
  const latest = rows.find(row => Number(row.rowRank) === 1 && row.sequence !== null) ?? null;
  const actionRows = rows.filter(row => row.sequence !== null);
  const latestAction = parseAction(latest?.action ?? null);
  const assignmentRow = actionRows.find(row => parseAction(row.action) === 'assign') ?? null;
  const historyRows = actionRows.filter(row => Number(row.rowRank) <= MAX_HISTORY);
  const historyTruncated = actionRows.some(row => Number(row.rowRank) > MAX_HISTORY);
  const status = latestAction === 'resolve' ? 'resolved' : 'open';
  const resolved = status === 'resolved' && latest
    ? {
      outcome: latest.outcome ?? '',
      actor: { userId: latest.actorUserId ?? '', name: latest.actorName ?? FORMER_USER },
      createdAt: latest.createdAt ?? '',
    }
    : null;
  return {
    eventId: first.eventId,
    position: Number(first.position),
    status,
    assignee: assignmentRow ? person(assignmentRow, 'assignee') : null,
    backup: assignmentRow ? person(assignmentRow, 'backup') : null,
    dueDate: assignmentRow?.dueDate ?? null,
    resolved,
    history: historyRows.map(workflowHistoryEntry),
    historyTruncated,
  };
}

export async function readPolicyEventWorkflow(
  database: D1Database,
  actor: WorkspaceActor,
  refs: readonly PolicyWorkflowRef[],
): Promise<PolicyWorkflowReadResult> {
  await createWorkspaceAccess(database).requireWorkspace(actor);
  const validated = validateRefs(refs);
  if (!await workflowTableAvailable(database)) return { available: false, states: {} };
  if (validated.length === 0) return { available: true, states: {} };

  const { results } = await database.prepare(workflowReadQuery)
    .bind(actor.workspaceId, actor.userId, JSON.stringify(validated), MAX_HISTORY + 1)
    .all<WorkflowRow>();
  const states: Record<string, PolicyEventWorkflowState> = {};
  for (const [key, rows] of groupWorkflowRows(results ?? [])) {
    states[key] = workflowStateFromRows(rows);
  }
  return { available: true, states };
}

export async function listAssignableMembers(
  database: D1Database,
  actor: { workspaceId: string; userId: string; fileId?: string },
  resolved?: ResolvedWorkspace,
): Promise<PolicyWorkflowMember[]> {
  await authorizeWorkspace(createWorkspaceAccess(database), actor, resolved, 'write-policy');
  if (actor.fileId !== undefined) {
    if (!validId(actor.fileId)) invalid();
    await createPolicyFiles(database).requireLookupAccess(
      { workspaceId: actor.workspaceId, userId: actor.userId, fileId: actor.fileId }, resolved,
    );
  }
  const { results } = await database.prepare(`SELECT workspace_member.user_id AS userId,
      ${displayName('account')} AS name
    FROM workspace_member
    LEFT JOIN user AS account ON account.id = workspace_member.user_id
    WHERE workspace_member.workspace_id = ?1
      AND ${allowedWorkspaceMember('workspace.policy.write')}
      AND workspace_member.role_id IN (${workspaceRoleList('workspace.read')})
      AND ${workspacePermissionPredicate('workspace.read', 'workspace_member.role_id', 'workspace_member.workspace_id')}
    ORDER BY name COLLATE NOCASE, workspace_member.user_id
    LIMIT ${MAX_MEMBERS}`)
    .bind(actor.workspaceId, actor.userId)
    .all<PolicyWorkflowMember>();
  return (results ?? []).map(row => ({ userId: row.userId, name: row.name ?? FORMER_USER }));
}

async function isEligibleReader(database: D1Database, workspaceId: string, userId: string): Promise<boolean> {
  const row = await database.prepare(`SELECT 1 AS ok FROM workspace_member AS member
    WHERE member.workspace_id = ?1 AND member.user_id = ?2
      AND member.role_id IN (${workspaceRoleList('workspace.read')})
      AND ${workspacePermissionPredicate('workspace.read', 'member.role_id', 'member.workspace_id')}
    LIMIT 1`).bind(workspaceId, userId).first<{ ok: number }>();
  return row !== null && row !== undefined;
}

async function requireWorkflowEvent(
  database: D1Database, actor: WorkflowFileActor, eventId: string, position: number,
): Promise<void> {
  const row = await database.prepare(`SELECT event.event_id AS eventId FROM policy_file_event AS event
    WHERE event.workspace_id = ?1 AND event.file_id = ?3
      AND event.event_id = ?4 AND event.position = ?5
      AND ${allowedPolicyFileMember('workspace.read')}
      AND ${allowedPolicyFileMember('workspace.policy.write')}`)
    .bind(actor.workspaceId, actor.userId, actor.fileId, eventId, position)
    .first<{ eventId: string }>();
  if (!row) throw new PolicyFileError('not-found');
}

async function currentWorkflowAction(
  database: D1Database, actor: WorkflowFileActor, eventId: string, position: number,
): Promise<PolicyWorkflowAction | null> {
  const row = await database.prepare(`SELECT action FROM policy_file_event_workflow
    WHERE workspace_id = ?1 AND file_id = ?2 AND event_id = ?3 AND position = ?4
    ORDER BY sequence DESC LIMIT 1`)
    .bind(actor.workspaceId, actor.fileId, eventId, position)
    .first<{ action: string }>();
  return parseAction(row?.action ?? null);
}

function requireInputEventId(value: unknown): string {
  if (!validId(value)) invalid();
  return value;
}

function requireInputPosition(value: unknown): number {
  if (!validPosition(value)) invalid();
  return value;
}

function requirePersonId(value: unknown): string {
  if (typeof value !== 'string') invalid();
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_PERSON) invalid();
  return trimmed;
}

function optionalPersonId(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') invalid();
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > MAX_PERSON) invalid();
  return trimmed;
}

function optionalDueDate(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) invalid();
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) invalid();
  return value;
}

function requireOutcome(value: unknown): string {
  if (typeof value !== 'string') invalid();
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_OUTCOME) invalid();
  return trimmed;
}

export async function assignPolicyEvent(
  database: D1Database,
  actor: WorkflowFileActor,
  input: {
    eventId: string; position: number; assigneeUserId: string;
    backupUserId?: string | null; dueDate?: string | null;
  },
  resolved?: ResolvedWorkspace,
): Promise<void> {
  await createPolicyFiles(database).requireLookupAccess(actor, resolved);
  const eventId = requireInputEventId(input?.eventId);
  const position = requireInputPosition(input?.position);
  const assigneeUserId = requirePersonId(input?.assigneeUserId);
  const backupUserId = optionalPersonId(input?.backupUserId);
  const dueDate = optionalDueDate(input?.dueDate);
  if (backupUserId !== null && backupUserId === assigneeUserId) invalid();

  await requireWorkflowEvent(database, actor, eventId, position);
  const latest = await currentWorkflowAction(database, actor, eventId, position);
  if (latest === 'resolve') invalid();
  if (!await isEligibleReader(database, actor.workspaceId, assigneeUserId)) invalid();
  if (backupUserId !== null && !await isEligibleReader(database, actor.workspaceId, backupUserId)) invalid();

  const createdAt = new Date().toISOString();
  const row = await database.prepare(`INSERT INTO policy_file_event_workflow(
      workspace_id, file_id, event_id, position, action, assignee_user_id, backup_user_id,
      due_date, outcome, actor_user_id, created_at)
    SELECT ?1, ?3, ?4, ?5, 'assign', ?6, ?7, ?8, NULL, ?2, ?9
    FROM policy_file AS file
    JOIN policy_file_event AS event
      ON event.workspace_id = file.workspace_id AND event.file_id = file.id
    WHERE file.workspace_id = ?1 AND file.id = ?3
      AND event.event_id = ?4 AND event.position = ?5
      AND ${allowedPolicyFileMember('workspace.read')}
      AND ${allowedPolicyFileMember('workspace.policy.write')}
      AND NOT EXISTS (
        SELECT 1 FROM policy_file_event_workflow AS latest
        WHERE latest.workspace_id = ?1 AND latest.file_id = ?3 AND latest.position = ?5
          AND latest.event_id = ?4
          AND latest.sequence = (
            SELECT MAX(sequence) FROM policy_file_event_workflow AS top
            WHERE top.workspace_id = ?1 AND top.file_id = ?3 AND top.position = ?5
              AND top.event_id = ?4
          )
          AND latest.action = 'resolve'
      )
      AND ${eligibleReaderSql('?6', '?1')}
      AND (?7 IS NULL OR ${eligibleReaderSql('?7', '?1')})
    RETURNING sequence`)
    .bind(actor.workspaceId, actor.userId, actor.fileId, eventId, position,
      assigneeUserId, backupUserId, dueDate, createdAt)
    .first<{ sequence: number }>();
  if (!row) {
    await requireWorkflowEvent(database, actor, eventId, position);
    invalid();
  }
}

export async function resolvePolicyEvent(
  database: D1Database,
  actor: WorkflowFileActor,
  input: { eventId: string; position: number; outcome: string },
  resolved?: ResolvedWorkspace,
): Promise<void> {
  await createPolicyFiles(database).requireLookupAccess(actor, resolved);
  const eventId = requireInputEventId(input?.eventId);
  const position = requireInputPosition(input?.position);
  const outcome = requireOutcome(input?.outcome);

  await requireWorkflowEvent(database, actor, eventId, position);
  const latest = await currentWorkflowAction(database, actor, eventId, position);
  if (latest === 'resolve') invalid();

  const createdAt = new Date().toISOString();
  const row = await database.prepare(`INSERT INTO policy_file_event_workflow(
      workspace_id, file_id, event_id, position, action, assignee_user_id, backup_user_id,
      due_date, outcome, actor_user_id, created_at)
    SELECT ?1, ?3, ?4, ?5, 'resolve', NULL, NULL, NULL, ?6, ?2, ?7
    FROM policy_file AS file
    JOIN policy_file_event AS event
      ON event.workspace_id = file.workspace_id AND event.file_id = file.id
    WHERE file.workspace_id = ?1 AND file.id = ?3
      AND event.event_id = ?4 AND event.position = ?5
      AND ${allowedPolicyFileMember('workspace.read')}
      AND ${allowedPolicyFileMember('workspace.policy.write')}
      AND NOT EXISTS (
        SELECT 1 FROM policy_file_event_workflow AS latest
        WHERE latest.workspace_id = ?1 AND latest.file_id = ?3 AND latest.position = ?5
          AND latest.event_id = ?4
          AND latest.sequence = (
            SELECT MAX(sequence) FROM policy_file_event_workflow AS top
            WHERE top.workspace_id = ?1 AND top.file_id = ?3 AND top.position = ?5
              AND top.event_id = ?4
          )
          AND latest.action = 'resolve'
      )
    RETURNING sequence`)
    .bind(actor.workspaceId, actor.userId, actor.fileId, eventId, position, outcome, createdAt)
    .first<{ sequence: number }>();
  if (!row) {
    await requireWorkflowEvent(database, actor, eventId, position);
    invalid();
  }
}

export async function reopenPolicyEvent(
  database: D1Database,
  actor: WorkflowFileActor,
  input: { eventId: string; position: number },
  resolved?: ResolvedWorkspace,
): Promise<void> {
  await createPolicyFiles(database).requireLookupAccess(actor, resolved);
  const eventId = requireInputEventId(input?.eventId);
  const position = requireInputPosition(input?.position);

  await requireWorkflowEvent(database, actor, eventId, position);
  const latest = await currentWorkflowAction(database, actor, eventId, position);
  if (latest !== 'resolve') invalid();

  const createdAt = new Date().toISOString();
  const row = await database.prepare(`INSERT INTO policy_file_event_workflow(
      workspace_id, file_id, event_id, position, action, assignee_user_id, backup_user_id,
      due_date, outcome, actor_user_id, created_at)
    SELECT ?1, ?3, ?4, ?5, 'reopen', NULL, NULL, NULL, NULL, ?2, ?6
    FROM policy_file AS file
    JOIN policy_file_event AS event
      ON event.workspace_id = file.workspace_id AND event.file_id = file.id
    WHERE file.workspace_id = ?1 AND file.id = ?3
      AND event.event_id = ?4 AND event.position = ?5
      AND ${allowedPolicyFileMember('workspace.read')}
      AND ${allowedPolicyFileMember('workspace.policy.write')}
      AND EXISTS (
        SELECT 1 FROM policy_file_event_workflow AS latest
        WHERE latest.workspace_id = ?1 AND latest.file_id = ?3 AND latest.position = ?5
          AND latest.event_id = ?4
          AND latest.sequence = (
            SELECT MAX(sequence) FROM policy_file_event_workflow AS top
            WHERE top.workspace_id = ?1 AND top.file_id = ?3 AND top.position = ?5
              AND top.event_id = ?4
          )
          AND latest.action = 'resolve'
      )
    RETURNING sequence`)
    .bind(actor.workspaceId, actor.userId, actor.fileId, eventId, position, createdAt)
    .first<{ sequence: number }>();
  if (!row) {
    await requireWorkflowEvent(database, actor, eventId, position);
    invalid();
  }
}
