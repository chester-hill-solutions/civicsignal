import { data } from 'react-router';
import { PolicyFileError } from '../../../src/web/policy-files.server';
import { WorkspaceAccessError, type ResolvedWorkspace } from '../../../src/web/workspace-access.server';
import {
  assignPolicyEvent,
  reopenPolicyEvent,
  resolvePolicyEvent,
} from '../../../src/web/policy-file-workflow.server';

export const policyWorkflowIntents = ['assign-event', 'resolve-event', 'reopen-event'] as const;
export type PolicyWorkflowIntent = (typeof policyWorkflowIntents)[number];

export type PolicyWorkflowActionResult =
  | { state: 'saved'; eventId: string; position: number }
  | { state: 'invalid' | 'forbidden' | 'unavailable' };

export function isPolicyWorkflowIntent(value: unknown): value is PolicyWorkflowIntent {
  return typeof value === 'string' && (policyWorkflowIntents as readonly string[]).includes(value);
}

const MAX_ID_LENGTH = 200;
const MAX_POSITION = 1_000_000_000;
const MAX_OUTCOME_LENGTH = 1000;

function invalid(headers: Headers) {
  return data<PolicyWorkflowActionResult>({ state: 'invalid' }, { status: 400, headers });
}

function requiredValue(form: FormData, name: string, maxLength: number): string | null {
  const values = form.getAll(name);
  if (values.length !== 1) return null;
  const [raw] = values;
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  return value.length > 0 && value.length <= maxLength ? value : null;
}

function optionalValue(form: FormData, name: string, maxLength: number): { ok: boolean; value: string | null } {
  const values = form.getAll(name);
  if (values.length === 0) return { ok: true, value: null };
  if (values.length > 1) return { ok: false, value: null };
  const [raw] = values;
  if (typeof raw !== 'string') return { ok: false, value: null };
  const value = raw.trim();
  if (value.length === 0) return { ok: true, value: null };
  return value.length <= maxLength ? { ok: true, value } : { ok: false, value: null };
}

function parsePosition(raw: string | null): number | null {
  if (raw === null || !/^\d+$/u.test(raw)) return null;
  const position = Number(raw);
  return Number.isSafeInteger(position) && position > 0 && position <= MAX_POSITION ? position : null;
}

function validDueDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const date = new Date(value + 'T00:00:00.000Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseAssignFields(form: FormData) {
  const assigneeUserId = requiredValue(form, 'assigneeUserId', MAX_ID_LENGTH);
  const backup = optionalValue(form, 'backupUserId', MAX_ID_LENGTH);
  const due = optionalValue(form, 'dueDate', 10);
  if (assigneeUserId === null || !backup.ok || !due.ok) return null;
  if (due.value !== null && !validDueDate(due.value)) return null;
  return { assigneeUserId, backupUserId: backup.value, dueDate: due.value };
}

async function runWorkflowMutation(headers: Headers, mutate: () => Promise<void>,
  saved: { eventId: string; position: number }) {
  try {
    await mutate();
    return data<PolicyWorkflowActionResult>({ state: 'saved', ...saved }, { headers });
  } catch (error) {
    if (error instanceof Response) throw error;
    if (error instanceof PolicyFileError) {
      if (error.code === 'not-found') throw new Response(null, { status: 404, headers });
      if (error.code === 'invalid') return invalid(headers);
      return data<PolicyWorkflowActionResult>({ state: 'unavailable' }, { status: 503, headers });
    }
    if (error instanceof WorkspaceAccessError) {
      if (error.status === 404) throw new Response(null, { status: 404, headers });
      if (error.status === 403) return data<PolicyWorkflowActionResult>({ state: 'forbidden' }, { status: 403, headers });
      return data<PolicyWorkflowActionResult>({ state: 'unavailable' }, { status: 503, headers });
    }
    return data<PolicyWorkflowActionResult>({ state: 'unavailable' }, { status: 503, headers });
  }
}

/**
 * Shared route action for the inbox and policy-file surfaces. Reads only the
 * bounded structural fields and workflow fields; event text, read receipts and
 * other client fields are never forwarded to the service.
 */
export async function runPolicyFileWorkflowIntent(options: {
  intent: PolicyWorkflowIntent;
  form: FormData;
  actor: { workspaceId: string; userId: string; fileId?: string };
  database: D1Database;
  headers: Headers;
  resolved: ResolvedWorkspace;
  routeFileId?: string;
}) {
  const { intent, form, database, headers, resolved } = options;
  const fileId = requiredValue(form, 'fileId', MAX_ID_LENGTH);
  const eventId = requiredValue(form, 'eventId', MAX_ID_LENGTH);
  const position = parsePosition(requiredValue(form, 'position', 20));
  if (fileId === null || eventId === null || position === null
    || (options.routeFileId !== undefined && fileId !== options.routeFileId)) {
    return invalid(headers);
  }
  const actor = { workspaceId: options.actor.workspaceId, userId: options.actor.userId, fileId };
  const saved = { eventId, position };
  if (intent === 'assign-event') {
    const fields = parseAssignFields(form);
    if (!fields) return invalid(headers);
    return runWorkflowMutation(headers, () => assignPolicyEvent(database, actor, { eventId, position, ...fields }, resolved), saved);
  }
  if (intent === 'resolve-event') {
    const outcome = requiredValue(form, 'outcome', MAX_OUTCOME_LENGTH);
    if (outcome === null) return invalid(headers);
    return runWorkflowMutation(headers, () => resolvePolicyEvent(database, actor, { eventId, position, outcome }, resolved), saved);
  }
  return runWorkflowMutation(headers, () => reopenPolicyEvent(database, actor, { eventId, position }, resolved), saved);
}
