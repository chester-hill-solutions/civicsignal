import { Miniflare } from 'miniflare';
import { RouterContextProvider } from 'react-router';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createWorkspaceAccess } from '../src/web/workspace-access.server';
import { applyHomeAuthMigrations } from './helpers/home-migrations';
import { evaluateFeature, featureKeys, type GateConfig } from '../services/home/app/gates';
import { appEnv, type AppEnv } from '../services/home/app/env.server';
import { workspaceGateContext, type WorkspaceGate } from '../services/home/app/middleware.server';

type HomeArgs = { context: RouterContextProvider; request: Request; url: URL; params: { workspaceId: string } };
type FileArgs = { context: RouterContextProvider; request: Request; url: URL; params: { workspaceId: string; fileId: string } };
type HomeRoute = { action: (args: HomeArgs) => Promise<unknown>; loader: (args: HomeArgs) => Promise<unknown> };
type FileRoute = { action: (args: FileArgs) => Promise<unknown>; loader: (args: FileArgs) => Promise<unknown> };

vi.mock('../src/web/auth.server', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/web/auth.server')>();
  return { ...actual, createAppAuth: () => ({
    async requireWorkspaceUser(request: Request) {
      const id = request.headers.get('x-fixture-user');
      if (!id) throw new Error('Expected a fixture session user');
      return { user: { id, email: `${id}@example.test`, emailVerified: true },
        headers: new Headers({ 'Cache-Control': 'private, no-store' }) };
    },
  }) };
});

const workspaceHomeRoute = await vi.importActual('../services/home/app/routes/workspace-home.tsx') as HomeRoute;
const policyFileRoute = await vi.importActual('../services/home/app/routes/policy-file.tsx') as FileRoute;

const workspaceId = 'wf-routes-workspace';
const otherWorkspaceId = 'wf-routes-other-workspace';
const fileId = 'wf-routes-file';
const otherFileId = 'wf-routes-other-file';
const secret = 'wf-routes-test-signing-secret-long-enough-012345';
const event1 = { eventId: 'wf-routes-event-1', position: 1 };
const event2 = { eventId: 'wf-routes-event-2', position: 2 };
const otherEvent = { eventId: 'wf-routes-other-event-1', position: 1 };

const users = {
  owner: { id: 'wf-owner', name: 'Owner One', role: 'owner' as const },
  editor: { id: 'wf-editor', name: 'Editor Two', role: 'member' as const },
  assignee: { id: 'wf-assignee', name: 'Amara Assignee', role: 'member' as const },
  backup: { id: 'wf-backup', name: 'Bao Backup', role: 'member' as const },
  viewer: { id: 'wf-viewer', name: 'Vera Viewer', role: 'viewer' as const },
  outsider: { id: 'wf-outsider', name: 'Owen Outsider', role: 'member' as const },
  otherOwner: { id: 'wf-other-owner', name: 'Other Owner', role: 'owner' as const },
};

const gateConfig: GateConfig = { plan: 'enterprise', disabled: false, quotaExhausted: false,
  killSwitch: new Set(), allowlist: {}, overrides: {} };
const gateActor = { workspaceId, role: 'owner' as const, canWritePolicy: true, canManageMembers: true };
const allFeatures = Object.fromEntries(featureKeys.map(key => [key, evaluateFeature(key, gateConfig, gateActor)])) as WorkspaceGate['features'];

function makeGate(database: D1Database, userId: string, role: 'owner' | 'admin' | 'member' | 'viewer', targetWorkspace = workspaceId): WorkspaceGate {
  const canWritePolicy = role !== 'viewer';
  return {
    workspaceId: targetWorkspace, workspaceName: targetWorkspace === workspaceId ? 'Workflow routes' : 'Other workspace',
    userId, role, canWritePolicy, canManageMembers: role === 'owner' || role === 'admin', plan: 'enterprise',
    headers: new Headers({ 'Cache-Control': 'private, no-store' }), database,
    access: createWorkspaceAccess(database), features: allFeatures,
  };
}

function makeEnv(database: D1Database): AppEnv {
  return { APP_AUTH_DB: database, APP_AUTH_SECRET: secret, WORKSPACE_GATE_PLAN: 'enterprise', PARLVU_PREVIEW: 'off' } as AppEnv;
}

function form(values: Record<string, string | string[]>) {
  const result = new FormData();
  for (const [key, value] of Object.entries(values)) {
    if (Array.isArray(value)) for (const item of value) result.append(key, item);
    else result.set(key, value);
  }
  return result;
}

function homeArgs(database: D1Database, options: {
  userId?: string; role?: 'owner' | 'admin' | 'member' | 'viewer'; targetWorkspace?: string; form?: FormData; search?: string;
} = {}): HomeArgs {
  const userId = options.userId ?? users.owner.id;
  const role = options.role ?? 'owner';
  const targetWorkspace = options.targetWorkspace ?? workspaceId;
  const url = new URL(`https://civicsignal.test/workspaces/${targetWorkspace}${options.search ?? ''}`);
  const request = new Request(url, { method: options.form ? 'POST' : 'GET', body: options.form,
    headers: { 'x-fixture-user': userId } });
  const context = new RouterContextProvider();
  context.set(appEnv, makeEnv(database));
  context.set(workspaceGateContext, makeGate(database, userId, role, targetWorkspace));
  return { context, request, url, params: { workspaceId: targetWorkspace } };
}

function fileArgs(database: D1Database, options: {
  userId?: string; role?: 'owner' | 'admin' | 'member' | 'viewer'; targetWorkspace?: string; targetFile?: string;
  form?: FormData; search?: string;
} = {}): FileArgs {
  const userId = options.userId ?? users.owner.id;
  const role = options.role ?? 'owner';
  const targetWorkspace = options.targetWorkspace ?? workspaceId;
  const targetFile = options.targetFile ?? fileId;
  const url = new URL(`https://civicsignal.test/workspaces/${targetWorkspace}/files/${targetFile}${options.search ?? ''}`);
  const request = new Request(url, { method: options.form ? 'POST' : 'GET', body: options.form,
    headers: { 'x-fixture-user': userId } });
  const context = new RouterContextProvider();
  context.set(appEnv, makeEnv(database));
  context.set(workspaceGateContext, makeGate(database, userId, role, targetWorkspace));
  return { context, request, url, params: { workspaceId: targetWorkspace, fileId: targetFile } };
}

function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('Expected fixture value');
  return value;
}

function payload<T>(result: unknown): T {
  if (!result || typeof result !== 'object' || !('data' in result)) throw new Error('Expected a React Router data response');
  return (result as { data: T }).data;
}

function resultStatus(result: unknown) {
  const init = (result as { init?: { status?: number } } | null)?.init;
  return typeof init?.status === 'number' ? init.status : 200;
}

function resultHeaders(result: unknown) {
  return new Headers((result as { init?: { headers?: HeadersInit } } | null)?.init?.headers);
}

async function rejectionStatus(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Response) return error.status;
    throw error;
  }
  throw new Error('Expected the route to throw a Response');
}

async function workflowRows(database: D1Database) {
  const { results } = await database.prepare(`SELECT workspace_id AS workspaceId, file_id AS fileId, event_id AS eventId,
      position, action, assignee_user_id AS assigneeUserId, backup_user_id AS backupUserId,
      due_date AS dueDate, outcome, actor_user_id AS actorUserId
    FROM policy_file_event_workflow ORDER BY sequence`).all<Record<string, unknown>>();
  return results ?? [];
}

async function receiptCount(database: D1Database) {
  const row = await database.prepare('SELECT COUNT(*) AS count FROM policy_file_event_read_receipt').first<{ count: number }>();
  return Number(row?.count ?? 0);
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1').sequential('policy-file workflow route integration in disposable D1', () => {
  let worker: Miniflare;
  let database: D1Database;

  beforeAll(async () => {
    const name = 'policy-file-workflow-routes-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(database);
    const now = '2026-12-16T18:00:00.000Z';
    await database.batch([
      database.prepare('INSERT INTO workspace(id,name) VALUES (?1,?2),(?3,?4)')
        .bind(workspaceId, 'Workflow routes', otherWorkspaceId, 'Other workspace'),
      database.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        (?1,'Owner One','wf-owner@example.test',1),(?2,'Editor Two','wf-editor@example.test',1),
        (?3,'Amara Assignee','wf-assignee@example.test',1),(?4,'Bao Backup','wf-backup@example.test',1),
        (?5,'Vera Viewer','wf-viewer@example.test',1),(?6,'Owen Outsider','wf-outsider@example.test',1),
        (?7,'Other Owner','wf-other-owner@example.test',1)`)
        .bind(users.owner.id, users.editor.id, users.assignee.id, users.backup.id, users.viewer.id, users.outsider.id, users.otherOwner.id),
      database.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('wf-m-owner',?1,?2,'owner'),('wf-m-editor',?1,?3,'member'),('wf-m-assignee',?1,?4,'member'),
        ('wf-m-backup',?1,?5,'member'),('wf-m-viewer',?1,?6,'viewer'),('wf-m-other',?7,?8,'owner')`)
        .bind(workspaceId, users.owner.id, users.editor.id, users.assignee.id, users.backup.id, users.viewer.id,
          otherWorkspaceId, users.otherOwner.id),
      database.prepare(`INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES
        (?1,?2,'Workflow route file',?3),(?4,?5,'Other tenant file',?6)`)
        .bind(workspaceId, fileId, users.owner.id, otherWorkspaceId, otherFileId, users.otherOwner.id),
      database.prepare(`INSERT INTO policy_file_event(event_id,workspace_id,file_id,position,source,native_id,
          language,revision_fingerprint,event_kind,source_url,first_observed_at,payload_json,provenance_json)
        VALUES
          (?1,?2,?3,?4,'gazette','native-1','en','fp-1','added','https://gazette.example/one',?5,'{"label":"Event one text"}','{"adapter":"fixture"}'),
          (?6,?2,?3,?7,'gazette','native-2','en','fp-2','corrected','https://gazette.example/two',?5,'{"label":"Event two text"}','{"adapter":"fixture"}'),
          (?8,?9,?10,?11,'gazette','other-1','en','fp-other','added','https://gazette.example/other',?5,'{"label":"Other tenant"}','{"adapter":"fixture"}')`)
        .bind(event1.eventId, workspaceId, fileId, event1.position, now,
          event2.eventId, event2.position, otherEvent.eventId, otherWorkspaceId, otherFileId, otherEvent.position),
    ]);
  }, 120_000);

  afterAll(async () => { await worker?.dispose(); });

  async function loadHome(userId = users.owner.id, role: 'owner' | 'admin' | 'member' | 'viewer' = 'owner') {
    const result = await workspaceHomeRoute.loader(homeArgs(database, { userId, role }));
    return payload<{
      workspace: { canWritePolicy: boolean }; assignableMembers: Array<{ userId: string; name: string }>;
      inbox: Promise<{ workflowAvailable: boolean; assignmentsAvailable: boolean; unreadTotal: number;
        items: Array<{ eventId: string; position: number; workflow: null | Record<string, unknown> }> }>;
    }>(result);
  }

  async function loadFile(userId = users.owner.id, role: 'owner' | 'admin' | 'member' | 'viewer' = 'owner') {
    const result = await policyFileRoute.loader(fileArgs(database, { userId, role }));
    return payload<{
      eventWorkflow: { available: boolean; states: Record<string, Record<string, unknown>> };
      assignableMembers: Array<{ userId: string; name: string }>;
      historyPage: { events: Array<{ eventId: string; position: number }> } | null;
      workspace: { canWritePolicy: boolean };
    }>(result);
  }

  function assignForm(targetFile = fileId, overrides: Record<string, string | string[]> = {}) {
    return form({
      intent: 'assign-event', fileId: targetFile, eventId: event1.eventId, position: String(event1.position),
      assigneeUserId: users.assignee.id, backupUserId: users.backup.id, dueDate: '2026-12-24', ...overrides,
    });
  }

  it('lets an editor assign through the inbox route and exposes state from both loaders while viewers stay read-only', async () => {
    const beforeHome = await loadHome(users.owner.id, 'owner');
    expect(beforeHome.workspace.canWritePolicy).toBe(true);
    expect(beforeHome.assignableMembers).toEqual(expect.arrayContaining([
      { userId: users.assignee.id, name: 'Amara Assignee' },
      { userId: users.backup.id, name: 'Bao Backup' },
    ]));
    expect(beforeHome.assignableMembers.some(member => member.userId === users.outsider.id)).toBe(false);
    expect(beforeHome.assignableMembers.some(member => member.userId === users.otherOwner.id)).toBe(false);
    const beforeInbox = await beforeHome.inbox;
    expect(beforeInbox.workflowAvailable).toBe(true);
    expect(beforeInbox.items.find(item => item.eventId === event1.eventId)?.workflow)
      .toMatchObject({ eventId: event1.eventId, status: 'open', assignee: null, backup: null, dueDate: null, resolved: null });
    expect((await receiptCount(database))).toBe(0);

    const viewerHome = await loadHome(users.viewer.id, 'viewer');
    expect(viewerHome.workspace.canWritePolicy).toBe(false);
    expect(viewerHome.assignableMembers).toEqual([]);
    const viewerInbox = await viewerHome.inbox;
    expect(viewerInbox.items.find(item => item.eventId === event1.eventId)?.workflow)
      .toMatchObject({ eventId: event1.eventId, status: 'open', assignee: null });

    const assign = await workspaceHomeRoute.action(homeArgs(database, {
      userId: users.editor.id, role: 'member', form: assignForm(),
    }));
    expect(resultStatus(assign)).toBe(200);
    expect(payload(assign)).toEqual({ state: 'saved', eventId: event1.eventId, position: event1.position });
    expect(resultHeaders(assign).get('Cache-Control')).toBe('private, no-store');
    const rows = await workflowRows(database);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      workspaceId, fileId, eventId: event1.eventId, position: event1.position, action: 'assign',
      assigneeUserId: users.assignee.id, backupUserId: users.backup.id, dueDate: '2026-12-24',
      actorUserId: users.editor.id, outcome: null,
    });

    const ownerHome = await loadHome(users.owner.id, 'owner');
    const ownerInbox = await ownerHome.inbox;
    const item = required(ownerInbox.items.find(entry => entry.eventId === event1.eventId));
    expect(item.workflow).toMatchObject({
      status: 'open', dueDate: '2026-12-24',
      assignee: { userId: users.assignee.id, name: 'Amara Assignee', eligible: true },
      backup: { userId: users.backup.id, name: 'Bao Backup', eligible: true },
    });
    const viewerLoaded = await loadHome(users.viewer.id, 'viewer');
    expect((await viewerLoaded.inbox).items.find(entry => entry.eventId === event1.eventId)?.workflow)
      .toMatchObject({ status: 'open', assignee: { userId: users.assignee.id } });

    const fileData = await loadFile(users.owner.id, 'owner');
    expect(fileData.assignableMembers.map(member => member.userId)).toEqual(expect.arrayContaining([users.assignee.id, users.backup.id]));
    expect(fileData.eventWorkflow.available).toBe(true);
    expect(fileData.eventWorkflow.states[`${fileId}:${event1.position}`]).toMatchObject({
      eventId: event1.eventId, status: 'open', dueDate: '2026-12-24',
      assignee: { userId: users.assignee.id, name: 'Amara Assignee', eligible: true },
    });
    expect(await receiptCount(database)).toBe(0);
  }, 30_000);

  it('rejects viewer mutations, non-member assignees, bounded invalid inputs and cross-workspace targets without writing rows', async () => {
    const initialRows = (await workflowRows(database)).length;

    const viewerHome = await workspaceHomeRoute.action(homeArgs(database, {
      userId: users.viewer.id, role: 'viewer', form: assignForm(),
    }));
    expect(resultStatus(viewerHome)).toBe(403);
    expect(payload(viewerHome)).toEqual({ state: 'forbidden' });

    const viewerFile = await policyFileRoute.action(fileArgs(database, {
      userId: users.viewer.id, role: 'viewer', form: assignForm(),
    }));
    expect(resultStatus(viewerFile)).toBe(403);
    expect(payload(viewerFile)).toEqual({ state: 'forbidden' });

    const fileEditor = await policyFileRoute.action(fileArgs(database, {
      userId: users.editor.id, role: 'member',
      form: assignForm(fileId, { assigneeUserId: users.outsider.id }),
    }));
    expect(resultStatus(fileEditor)).toBe(400);
    expect(payload(fileEditor)).toEqual({ state: 'invalid' });

    const homeInvalidOutcome = await policyFileRoute.action(fileArgs(database, {
      userId: users.editor.id, role: 'member',
      form: form({ intent: 'resolve-event', fileId, eventId: event2.eventId, position: String(event2.position),
        outcome: 'x'.repeat(1001) }),
    }));
    expect(resultStatus(homeInvalidOutcome)).toBe(400);
    expect(payload(homeInvalidOutcome)).toEqual({ state: 'invalid' });

    const invalidDate = await policyFileRoute.action(fileArgs(database, {
      userId: users.editor.id, role: 'member', form: assignForm(fileId, { dueDate: '2026-02-30' }),
    }));
    expect(resultStatus(invalidDate)).toBe(400);
    expect(payload(invalidDate)).toEqual({ state: 'invalid' });

    const duplicateFields = await policyFileRoute.action(fileArgs(database, {
      userId: users.editor.id, role: 'member',
      form: form({ intent: 'assign-event', fileId: [fileId, fileId], eventId: event1.eventId, position: '1',
        assigneeUserId: users.assignee.id }),
    }));
    expect(resultStatus(duplicateFields)).toBe(400);
    expect(payload(duplicateFields)).toEqual({ state: 'invalid' });

    const invalidPosition = await workspaceHomeRoute.action(homeArgs(database, {
      userId: users.editor.id, role: 'member',
      form: form({ intent: 'resolve-event', fileId, eventId: event1.eventId, position: '0', outcome: 'Done' }),
    }));
    expect(resultStatus(invalidPosition)).toBe(400);
    expect(payload(invalidPosition)).toEqual({ state: 'invalid' });

    const mismatch = await policyFileRoute.action(fileArgs(database, {
      userId: users.editor.id, role: 'member', form: assignForm(otherFileId),
    }));
    expect(resultStatus(mismatch)).toBe(400);
    expect(payload(mismatch)).toEqual({ state: 'invalid' });

    const crossWorkspace = await rejectionStatus(workspaceHomeRoute.action(homeArgs(database, {
      userId: users.outsider.id, role: 'member', form: assignForm(otherFileId, { eventId: otherEvent.eventId }),
    })));
    expect(crossWorkspace).toBe(404);
    const crossPolicyFile = await rejectionStatus(policyFileRoute.action(fileArgs(database, {
      userId: users.otherOwner.id, role: 'owner', targetWorkspace: otherWorkspaceId, targetFile: otherFileId,
      form: assignForm(otherFileId, { eventId: event1.eventId }),
    })));
    expect(crossPolicyFile).toBe(404);

    expect((await workflowRows(database)).length).toBe(initialRows);
    expect(await receiptCount(database)).toBe(0);
  }, 30_000);

  it('resolves with outcome while leaving personal unread and read receipts untouched, then reopens preserving history', async () => {
    const initialHome = await loadHome(users.owner.id, 'owner');
    const unreadBefore = (await initialHome.inbox).unreadTotal;
    const receiptsBefore = await receiptCount(database);
    const eventRowBefore = await database.prepare(`SELECT payload_json AS payloadJson, before_json AS beforeJson,
      after_json AS afterJson FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2 AND event_id=?3`)
      .bind(workspaceId, fileId, event1.eventId).first<Record<string, unknown>>();

    const resolve = await policyFileRoute.action(fileArgs(database, {
      userId: users.editor.id, role: 'member',
      form: form({ intent: 'resolve-event', fileId, eventId: event1.eventId, position: '1',
        outcome: '  Committee follow-up completed.  ', body: 'forged event text', readState: 'read' }),
    }));
    expect(resultStatus(resolve)).toBe(200);
    expect(payload(resolve)).toEqual({ state: 'saved', eventId: event1.eventId, position: 1 });

    const rowsAfterResolve = await workflowRows(database);
    expect(rowsAfterResolve.at(-1)).toMatchObject({
      action: 'resolve', eventId: event1.eventId, position: 1,
      outcome: 'Committee follow-up completed.', actorUserId: users.editor.id,
    });
    expect(await receiptCount(database)).toBe(receiptsBefore);
    const eventRowAfter = await database.prepare(`SELECT payload_json AS payloadJson, before_json AS beforeJson,
      after_json AS afterJson FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2 AND event_id=?3`)
      .bind(workspaceId, fileId, event1.eventId).first<Record<string, unknown>>();
    expect(eventRowAfter).toEqual(eventRowBefore);
    const afterHome = await loadHome(users.owner.id, 'owner');
    expect((await afterHome.inbox).unreadTotal).toBe(unreadBefore);
    const resolvedInboxItem = required((await afterHome.inbox).items.find(item => item.eventId === event1.eventId));
    expect(resolvedInboxItem.workflow).toMatchObject({
      status: 'resolved',
      resolved: { outcome: 'Committee follow-up completed.', actor: { userId: users.editor.id, name: 'Editor Two' } },
    });

    const fileResolved = await loadFile(users.viewer.id, 'viewer');
    expect(fileResolved.eventWorkflow.available).toBe(true);
    const resolvedState = required(fileResolved.eventWorkflow.states[`${fileId}:${event1.position}`]);
    expect(resolvedState).toMatchObject({
      status: 'resolved',
      resolved: { outcome: 'Committee follow-up completed.', actor: { userId: users.editor.id, name: 'Editor Two' } },
      assignee: { userId: users.assignee.id, name: 'Amara Assignee' },
    });
    const resolvedHistory = resolvedState.history as Array<Record<string, unknown>>;
    expect(resolvedHistory[0]).toMatchObject({ action: 'resolve', outcome: 'Committee follow-up completed.' });

    const duplicateResolve = await policyFileRoute.action(fileArgs(database, {
      userId: users.editor.id, role: 'member',
      form: form({ intent: 'resolve-event', fileId, eventId: event1.eventId, position: '1', outcome: 'Again' }),
    }));
    expect(resultStatus(duplicateResolve)).toBe(400);
    expect(payload(duplicateResolve)).toEqual({ state: 'invalid' });
    expect((await workflowRows(database)).length).toBe(rowsAfterResolve.length);

    const reopen = await workspaceHomeRoute.action(homeArgs(database, {
      userId: users.editor.id, role: 'member',
      form: form({ intent: 'reopen-event', fileId, eventId: event1.eventId, position: '1' }),
    }));
    expect(resultStatus(reopen)).toBe(200);
    expect(payload(reopen)).toEqual({ state: 'saved', eventId: event1.eventId, position: 1 });

    const afterReopen = await loadFile(users.owner.id, 'owner');
    const reopenedState = required(afterReopen.eventWorkflow.states[`${fileId}:${event1.position}`]);
    expect(reopenedState).toMatchObject({ status: 'open', resolved: null });
    expect(reopenedState.assignee).toMatchObject({ userId: users.assignee.id, name: 'Amara Assignee' });
    const history = reopenedState.history as Array<Record<string, unknown>>;
    expect(history[0]).toMatchObject({ action: 'reopen' });
    expect(history.some(entry => entry.action === 'resolve' && entry.outcome === 'Committee follow-up completed.')).toBe(true);
    expect(history.some(entry => entry.action === 'assign' && entry.assignee && (entry.assignee as { userId: string }).userId === users.assignee.id)).toBe(true);
    const afterReopenHome = await loadHome(users.viewer.id, 'viewer');
    expect((await afterReopenHome.inbox).unreadTotal).toBe(unreadBefore);
    expect(await receiptCount(database)).toBe(receiptsBefore);
    expect((await workflowRows(database)).map(row => row.action)).toEqual(['assign', 'resolve', 'reopen']);
  }, 30_000);

  it('falls back honestly when the workflow table is missing and refuses mutations with 503', async () => {
    const name = 'policy-file-workflow-routes-unmigrated-test';
    const fallbackWorker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    try {
      const unmigrated = await fallbackWorker.getD1Database('DB', name);
      await applyHomeAuthMigrations(unmigrated);
      await unmigrated.prepare('DROP TABLE policy_file_event_workflow').run();
      await unmigrated.batch([
        unmigrated.prepare('INSERT INTO workspace(id,name) VALUES (?1,?2)').bind(workspaceId, 'Unmigrated workflow'),
        unmigrated.prepare('INSERT INTO user(id,name,email,email_verified) VALUES (?1,?2,?3,1)')
          .bind(users.owner.id, 'Owner One', 'unmigrated@example.test'),
        unmigrated.prepare("INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES ('wf-unmigrated',?1,?2,'owner')")
          .bind(workspaceId, users.owner.id),
        unmigrated.prepare('INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES (?1,?2,?3,?4)')
          .bind(workspaceId, fileId, 'Unmigrated file', users.owner.id),
        unmigrated.prepare(`INSERT INTO policy_file_event(event_id,workspace_id,file_id,position,source,native_id,
            language,revision_fingerprint,event_kind,source_url,first_observed_at,payload_json,provenance_json)
          VALUES (?1,?2,?3,1,'gazette','unmigrated-1','en','fp-u','added','https://gazette.example/u',
            '2026-12-16T18:00:00.000Z','{}','{}')`).bind(event1.eventId, workspaceId, fileId),
      ]);
      const fileResult = await policyFileRoute.loader(fileArgs(unmigrated, { userId: users.owner.id, role: 'owner' }));
      const fileData = payload<{ eventWorkflow: { available: boolean; states: Record<string, unknown> }; assignableMembers: unknown[] }>(fileResult);
      expect(fileData.eventWorkflow).toEqual({ available: false, states: {} });
      expect(Array.isArray(fileData.assignableMembers)).toBe(true);

      const homeData = payload<{ inbox: Promise<{ workflowAvailable: boolean; assignmentsAvailable: boolean }> }>(
        await workspaceHomeRoute.loader(homeArgs(unmigrated, { userId: users.owner.id, role: 'owner' })));
      const inbox = await homeData.inbox;
      expect(inbox.workflowAvailable).toBe(false);
      expect(inbox.assignmentsAvailable).toBe(false);

      const homeAssign = await workspaceHomeRoute.action(homeArgs(unmigrated, {
        userId: users.owner.id, role: 'owner',
        form: form({ intent: 'assign-event', fileId, eventId: event1.eventId, position: '1', assigneeUserId: users.owner.id }),
      }));
      expect(resultStatus(homeAssign)).toBe(503);
      expect(payload(homeAssign)).toEqual({ state: 'unavailable' });

      const fileResolve = await policyFileRoute.action(fileArgs(unmigrated, {
        userId: users.owner.id, role: 'owner',
        form: form({ intent: 'resolve-event', fileId, eventId: event1.eventId, position: '1', outcome: 'Done' }),
      }));
      expect(resultStatus(fileResolve)).toBe(503);
      expect(payload(fileResolve)).toEqual({ state: 'unavailable' });
    } finally {
      await fallbackWorker.dispose();
    }
  }, 30_000);
});
