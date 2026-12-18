import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { workerdAuthD1 } from './helpers/workerd-auth-d1';
import { WorkspaceAccessError } from '../src/web/workspace-access.server';
import {
  assignPolicyEvent,
  listAssignableMembers,
  policyEventWorkflowKey,
  readPolicyEventWorkflow,
  reopenPolicyEvent,
  resolvePolicyEvent,
} from '../src/web/policy-file-workflow.server';

const workspaceId = 'wf-workspace';
const otherWorkspaceId = 'wf-other-workspace';
const ownerId = 'wf-owner';
const memberId = 'wf-member';
const backupId = 'wf-backup';
const viewerId = 'wf-viewer';
const removedId = 'wf-removed';
const outsiderId = 'wf-outsider';
const fileId = 'wf-file';
const otherFileId = 'wf-file-2';
const otherWorkspaceFileId = 'wf-file';

const owner = { workspaceId, userId: ownerId };
const member = { workspaceId, userId: memberId };
const viewer = { workspaceId, userId: viewerId };
const ownerOnFile = { ...owner, fileId };
const memberOnFile = { ...member, fileId };
const viewerOnFile = { ...viewer, fileId };

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('shared policy-file event workflow in disposable D1', () => {
  let worker: Awaited<ReturnType<typeof workerdAuthD1>>;
  let db: D1Database;
  let eventCounter = 0;

  async function seedEvent(file = fileId, workspace = workspaceId) {
    const eventId = `wf-event-${++eventCounter}`;
    const row = await db.prepare(`SELECT COALESCE(MAX(position), 0) + 1 AS position
      FROM policy_file_event WHERE workspace_id = ?1 AND file_id = ?2`)
      .bind(workspace, file).first<{ position: number }>();
    const position = Number(row?.position ?? 1);
    await db.prepare(`INSERT INTO policy_file_event
      (event_id, workspace_id, file_id, position, source, native_id, language, revision_fingerprint,
        event_kind, first_observed_at, payload_json, provenance_json)
      VALUES (?1, ?2, ?3, ?4, 'gazette', ?5, 'en', ?6, 'added', '2026-12-16T12:00:00.000Z',
        '{"label":"fixture"}', '{"adapter":"workflow-test"}')`)
      .bind(eventId, workspace, file, position, eventId, `fingerprint-${eventId}`).run();
    return { eventId, position, fileId: file };
  }

  async function readOne(actor: { workspaceId: string; userId: string }, ref: { fileId: string; eventId: string; position: number }) {
    const result = await readPolicyEventWorkflow(db, actor, [ref]);
    expect(result.available).toBe(true);
    return result.states[policyEventWorkflowKey(ref.fileId, ref.position)];
  }

  beforeAll(async () => {
    worker = await workerdAuthD1('policy-file-workflow-test');
    db = worker.db;
    await db.batch([
      db.prepare('INSERT INTO workspace(id, name) VALUES (?1, ?2), (?3, ?4)')
        .bind(workspaceId, 'Workflow fixture', otherWorkspaceId, 'Other workflow fixture'),
      db.prepare(`INSERT INTO user(id, name, email, email_verified) VALUES
        (?1, 'Workflow Owner', 'wf-owner@example.test', 1),
        (?2, 'Workflow Member', 'wf-member@example.test', 1),
        (?3, 'Workflow Backup', 'wf-backup@example.test', 1),
        (?4, 'Workflow Viewer', 'wf-viewer@example.test', 1),
        (?5, 'Workflow Removed', 'wf-removed@example.test', 1),
        (?6, 'Workflow Outsider', 'wf-outsider@example.test', 1)`)
        .bind(ownerId, memberId, backupId, viewerId, removedId, outsiderId),
      db.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES
        ('wf-owner-member', ?1, ?2, 'owner'),
        ('wf-member-member', ?1, ?3, 'member'),
        ('wf-backup-member', ?1, ?4, 'member'),
        ('wf-viewer-member', ?1, ?5, 'viewer'),
        ('wf-removed-member', ?1, ?6, 'member'),
        ('wf-outsider-member', ?7, ?8, 'owner')`)
        .bind(workspaceId, ownerId, memberId, backupId, viewerId, removedId, otherWorkspaceId, outsiderId),
      db.prepare(`INSERT INTO policy_file(workspace_id, id, title, created_by) VALUES
        (?1, ?2, 'Workflow file', ?3),
        (?1, ?4, 'Second workflow file', ?3),
        (?5, ?2, 'Other workflow file', ?6)`)
        .bind(workspaceId, fileId, ownerId, otherFileId, otherWorkspaceId, outsiderId),
    ]);
  }, 120_000);

  afterAll(async () => { await worker?.dispose(); });

  it('keeps workflow rows append-only and leaves the event row untouched', async () => {
    const ref = await seedEvent();
    const before = await db.prepare('SELECT * FROM policy_file_event WHERE event_id = ?1')
      .bind(ref.eventId).first<Record<string, unknown>>();
    await assignPolicyEvent(db, ownerOnFile, { ...ref, assigneeUserId: memberId, dueDate: '2026-12-31' });
    const row = await db.prepare('SELECT sequence FROM policy_file_event_workflow WHERE event_id = ?1')
      .bind(ref.eventId).first<{ sequence: number }>();
    expect(row?.sequence).toBeGreaterThan(0);
    await expect(db.prepare("UPDATE policy_file_event_workflow SET action = 'resolve' WHERE sequence = ?1")
      .bind(row?.sequence).run()).rejects.toThrow(/append-only/iu);
    await expect(db.prepare('DELETE FROM policy_file_event_workflow WHERE sequence = ?1')
      .bind(row?.sequence).run()).rejects.toThrow(/append-only/iu);
    const after = await db.prepare('SELECT * FROM policy_file_event WHERE event_id = ?1')
      .bind(ref.eventId).first<Record<string, unknown>>();
    expect(after).toEqual(before);
    const state = await readOne(owner, ref);
    expect(state).toMatchObject({ status: 'open', assignee: { userId: memberId, eligible: true }, dueDate: '2026-12-31' });
  });

  it('returns a default open state for an existing event with no workflow rows', async () => {
    const ref = await seedEvent();
    expect(await readOne(member, ref)).toEqual({
      eventId: ref.eventId, position: ref.position, status: 'open',
      assignee: null, backup: null, dueDate: null, resolved: null,
      history: [], historyTruncated: false,
    });
  });

  it('assigns an owner, backup and optional calendar due date with self-assignment and viewers as readers', async () => {
    const ref = await seedEvent();
    // A readable viewer is a valid assignee/backup under workspace.read eligibility.
    await assignPolicyEvent(db, ownerOnFile, {
      ...ref, assigneeUserId: viewerId, backupUserId: memberId, dueDate: '2028-02-29',
    });
    let state = await readOne(viewer, ref);
    expect(state).toMatchObject({
      status: 'open',
      assignee: { userId: viewerId, name: 'Workflow Viewer', eligible: true },
      backup: { userId: memberId, name: 'Workflow Member', eligible: true },
      dueDate: '2028-02-29',
      resolved: null,
    });
    expect(state?.history).toHaveLength(1);
    expect(state?.history[0]).toMatchObject({
      action: 'assign', actor: { userId: ownerId, name: 'Workflow Owner' },
      assignee: { userId: viewerId, eligible: true },
      backup: { userId: memberId, eligible: true },
      dueDate: '2028-02-29', outcome: null,
    });
    expect(state?.history[0]?.sequence).toEqual(expect.any(Number));
    expect(state?.history[0]?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/u);

    // Self-assignment is allowed; empty optional values clear backup/due date.
    await assignPolicyEvent(db, memberOnFile, {
      ...ref, assigneeUserId: memberId, backupUserId: '', dueDate: null,
    });
    state = await readOne(owner, ref);
    expect(state).toMatchObject({
      assignee: { userId: memberId, eligible: true }, backup: null, dueDate: null,
      historyTruncated: false,
    });
    expect(state?.history.map(entry => entry.action)).toEqual(['assign', 'assign']);
    expect(state?.history[0]?.actor).toEqual({ userId: memberId, name: 'Workflow Member' });
  });

  it('resolves with bounded outcome, keeps assignment visible, and reopens preserving history', async () => {
    const ref = await seedEvent();
    await assignPolicyEvent(db, ownerOnFile, {
      ...ref, assigneeUserId: memberId, backupUserId: backupId, dueDate: '2026-12-31',
    });
    await resolvePolicyEvent(db, ownerOnFile, { ...ref, outcome: '  Cleared after review  ' });
    let state = await readOne(member, ref);
    expect(state).toMatchObject({
      status: 'resolved',
      assignee: { userId: memberId, name: 'Workflow Member', eligible: true },
      backup: { userId: backupId, name: 'Workflow Backup', eligible: true },
      dueDate: '2026-12-31',
      resolved: { outcome: 'Cleared after review', actor: { userId: ownerId, name: 'Workflow Owner' } },
    });
    expect(state?.resolved?.createdAt).toEqual(expect.any(String));
    expect(state?.history.map(entry => entry.action)).toEqual(['resolve', 'assign']);
    expect(state?.history[0]).toMatchObject({
      action: 'resolve', outcome: 'Cleared after review', assignee: null, backup: null, dueDate: null,
      actor: { userId: ownerId },
    });

    // Reassignment is refused while resolved; history is not rewritten.
    await expect(assignPolicyEvent(db, ownerOnFile, { ...ref, assigneeUserId: backupId }))
      .rejects.toMatchObject({ code: 'invalid' });
    await expect(resolvePolicyEvent(db, ownerOnFile, { ...ref, outcome: 'again' }))
      .rejects.toMatchObject({ code: 'invalid' });

    await reopenPolicyEvent(db, memberOnFile, ref);
    state = await readOne(owner, ref);
    expect(state).toMatchObject({
      status: 'open', resolved: null,
      assignee: { userId: memberId, eligible: true },
      backup: { userId: backupId, eligible: true },
      dueDate: '2026-12-31',
    });
    expect(state?.history.map(entry => entry.action)).toEqual(['reopen', 'resolve', 'assign']);
    expect(state?.history[1]).toMatchObject({ action: 'resolve', outcome: 'Cleared after review' });
    expect(state?.history[0]).toMatchObject({
      action: 'reopen', actor: { userId: memberId, name: 'Workflow Member' },
      assignee: null, backup: null, dueDate: null, outcome: null,
    });
    await expect(reopenPolicyEvent(db, ownerOnFile, ref)).rejects.toMatchObject({ code: 'invalid' });

    // Assignment can be replaced once reopened; resolution can happen again.
    await assignPolicyEvent(db, ownerOnFile, { ...ref, assigneeUserId: backupId });
    await resolvePolicyEvent(db, memberOnFile, { ...ref, outcome: 'Second outcome' });
    state = await readOne(owner, ref);
    expect(state).toMatchObject({
      status: 'resolved', assignee: { userId: backupId }, backup: null, dueDate: null,
      resolved: { outcome: 'Second outcome', actor: { userId: memberId } },
    });
    expect(state?.history.map(entry => entry.action))
      .toEqual(['resolve', 'assign', 'reopen', 'resolve', 'assign']);
  });

  it('rejects wrong-state transitions and invalid or missing events and inputs', async () => {
    const ref = await seedEvent();
    const otherRef = await seedEvent();
    await expect(reopenPolicyEvent(db, ownerOnFile, ref)).rejects.toMatchObject({ code: 'invalid' });
    await expect(assignPolicyEvent(db, ownerOnFile, { ...ref, assigneeUserId: memberId })).resolves.toBeUndefined();
    await resolvePolicyEvent(db, ownerOnFile, { ...ref, outcome: 'done' });

    await expect(assignPolicyEvent(db, ownerOnFile, { ...ref, assigneeUserId: memberId }))
      .rejects.toMatchObject({ code: 'invalid' });
    await expect(resolvePolicyEvent(db, ownerOnFile, { ...ref, outcome: 'again' }))
      .rejects.toMatchObject({ code: 'invalid' });

    // Mismatched event id/position, nonexistent event, wrong file, and missing file.
    await expect(assignPolicyEvent(db, ownerOnFile, {
      eventId: otherRef.eventId, position: ref.position, assigneeUserId: memberId,
    })).rejects.toMatchObject({ code: 'not-found' });
    await expect(assignPolicyEvent(db, ownerOnFile, {
      eventId: 'missing-event', position: 1, assigneeUserId: memberId,
    })).rejects.toMatchObject({ code: 'not-found' });
    await expect(assignPolicyEvent(db, { ...owner, fileId: otherFileId }, {
      ...ref, assigneeUserId: memberId,
    })).rejects.toMatchObject({ code: 'not-found' });
    await expect(assignPolicyEvent(db, { ...owner, fileId: 'missing-file' }, {
      ...ref, assigneeUserId: memberId,
    })).rejects.toMatchObject({ code: 'not-found' });
    await expect(resolvePolicyEvent(db, ownerOnFile, { ...otherRef, outcome: 'x' })).resolves.toBeUndefined();

    for (const invalidRef of [
      { ...ref, position: 0 }, { ...ref, position: -1 }, { ...ref, position: 1.5 },
      { ...ref, eventId: ' ' }, { ...ref, eventId: 'x'.repeat(201) },
    ]) {
      await expect(assignPolicyEvent(db, ownerOnFile, { ...invalidRef, assigneeUserId: memberId }))
        .rejects.toMatchObject({ code: 'invalid' });
    }
    for (const assignee of ['', '   ', 'x'.repeat(161), outsiderId]) {
      await expect(assignPolicyEvent(db, ownerOnFile, { ...otherRef, assigneeUserId: assignee }))
        .rejects.toMatchObject({ code: 'invalid' });
    }
    // backup must differ from assignee and must also be eligible.
    await expect(assignPolicyEvent(db, ownerOnFile, {
      ...otherRef, assigneeUserId: memberId, backupUserId: memberId,
    })).rejects.toMatchObject({ code: 'invalid' });
    await expect(assignPolicyEvent(db, ownerOnFile, {
      ...otherRef, assigneeUserId: memberId, backupUserId: outsiderId,
    })).rejects.toMatchObject({ code: 'invalid' });
    await expect(assignPolicyEvent(db, ownerOnFile, {
      ...otherRef, assigneeUserId: memberId, backupUserId: 'x'.repeat(161),
    })).rejects.toMatchObject({ code: 'invalid' });

    for (const dueDate of ['', '2026-02-29', '2026-13-01', '2026-1-1', 'not-a-date', '2026-12-31T00:00:00Z']) {
      await expect(assignPolicyEvent(db, ownerOnFile, { ...otherRef, assigneeUserId: memberId, dueDate }))
        .rejects.toMatchObject({ code: 'invalid' });
    }
    for (const outcome of ['', '   ', 'x'.repeat(1001)]) {
      await expect(resolvePolicyEvent(db, ownerOnFile, { ...otherRef, outcome }))
        .rejects.toMatchObject({ code: 'invalid' });
    }
    // A 1000-character outcome is accepted and stored exactly.
    const longRef = await seedEvent();
    const longOutcome = 'y'.repeat(1000);
    await resolvePolicyEvent(db, ownerOnFile, { ...longRef, outcome: longOutcome });
    expect((await readOne(owner, longRef))?.resolved?.outcome).toBe(longOutcome);

    // A viewer can read but cannot mutate.
    await expect(assignPolicyEvent(db, viewerOnFile, { ...ref, assigneeUserId: memberId }))
      .rejects.toBeInstanceOf(WorkspaceAccessError);
    await expect(resolvePolicyEvent(db, viewerOnFile, { ...ref, outcome: 'x' }))
      .rejects.toMatchObject({ status: 403 });
    await expect(reopenPolicyEvent(db, viewerOnFile, ref)).rejects.toMatchObject({ status: 403 });
  }, 30_000);

  it('rejects unreadable members after a read-permission override and reflects eligibility changes', async () => {
    const ref = await seedEvent();
    await db.prepare(`INSERT INTO workspace_feature_permission(id, workspace_id, role_id, feature_id, allowed)
      VALUES ('wf-viewer-read-deny', ?1, 'viewer', 'workspace.read', 0)
      ON CONFLICT(workspace_id, role_id, feature_id) DO UPDATE SET allowed = excluded.allowed`)
      .bind(workspaceId).run();
    try {
      await expect(assignPolicyEvent(db, ownerOnFile, { ...ref, assigneeUserId: viewerId }))
        .rejects.toMatchObject({ code: 'invalid' });
      await expect(assignPolicyEvent(db, ownerOnFile, {
        ...ref, assigneeUserId: memberId, backupUserId: viewerId,
      })).rejects.toMatchObject({ code: 'invalid' });
      const listed = await listAssignableMembers(db, owner);
      expect(listed.map(row => row.userId)).not.toContain(viewerId);
      // The viewer also cannot read shared workflow state once workspace.read is denied.
      await expect(readPolicyEventWorkflow(db, viewer, [ref])).rejects.toMatchObject({ status: 404 });
    } finally {
      await db.prepare("DELETE FROM workspace_feature_permission WHERE id = 'wf-viewer-read-deny'").run();
    }

    const removedRef = await seedEvent();
    await assignPolicyEvent(db, ownerOnFile, { ...removedRef, assigneeUserId: removedId });
    expect((await readOne(owner, removedRef))?.assignee?.eligible).toBe(true);
    await db.prepare("DELETE FROM workspace_member WHERE id = 'wf-removed-member'").run();
    try {
      const state = await readOne(owner, removedRef);
      expect(state).toMatchObject({
        assignee: { userId: removedId, name: 'Workflow Removed', eligible: false },
      });
      expect(state?.history).toHaveLength(1);
      expect(state?.history[0]?.assignee).toMatchObject({ userId: removedId, eligible: false });
      await expect(assignPolicyEvent(db, ownerOnFile, { ...removedRef, assigneeUserId: removedId }))
        .rejects.toMatchObject({ code: 'invalid' });
      await expect(readPolicyEventWorkflow(db, { workspaceId, userId: removedId }, [removedRef]))
        .rejects.toMatchObject({ status: 404 });
    } finally {
      await db.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id)
        VALUES ('wf-removed-member', ?1, ?2, 'member')`).bind(workspaceId, removedId).run();
    }
  });

  it('lists only current readable members for editors and rejects viewers and outsiders', async () => {
    const expected = [
      { userId: backupId, name: 'Workflow Backup' },
      { userId: memberId, name: 'Workflow Member' },
      { userId: ownerId, name: 'Workflow Owner' },
      { userId: removedId, name: 'Workflow Removed' },
      { userId: viewerId, name: 'Workflow Viewer' },
    ];
    expect(await listAssignableMembers(db, owner)).toEqual(expected);
    expect(await listAssignableMembers(db, member)).toEqual(expected);
    expect(await listAssignableMembers(db, { ...owner, fileId })).toEqual(expected);
    await expect(listAssignableMembers(db, viewer)).rejects.toMatchObject({ status: 403 });
    await expect(listAssignableMembers(db, { workspaceId, userId: outsiderId }))
      .rejects.toMatchObject({ status: 404 });
    await expect(listAssignableMembers(db, { ...owner, fileId: 'missing-file' }))
      .rejects.toMatchObject({ code: 'not-found' });
  });

  it('isolates reads and writes by workspace, file, event identity and caps refs', async () => {
    const local = await seedEvent();
    const localFileTwo = await seedEvent(otherFileId);
    const foreign = await seedEvent(otherWorkspaceFileId, otherWorkspaceId);
    await assignPolicyEvent(db, ownerOnFile, { ...local, assigneeUserId: memberId });

    const result = await readPolicyEventWorkflow(db, owner, [
      local,
      local,
      { ...local, eventId: foreign.eventId },
      foreign,
      { ...localFileTwo, position: 999 },
      { fileId: 'missing-file', eventId: local.eventId, position: local.position },
    ]);
    expect(result.available).toBe(true);
    expect(Object.keys(result.states)).toEqual([policyEventWorkflowKey(local.fileId, local.position)]);
    expect(result.states[policyEventWorkflowKey(local.fileId, local.position)]?.assignee?.userId).toBe(memberId);

    // The other workspace can read its own event independently.
    const foreignState = await readOne({ workspaceId: otherWorkspaceId, userId: outsiderId }, foreign);
    expect(foreignState).toMatchObject({ status: 'open', assignee: null });
    await expect(assignPolicyEvent(db, { workspaceId: otherWorkspaceId, userId: ownerId, fileId: foreign.fileId }, {
      ...foreign, assigneeUserId: outsiderId,
    })).rejects.toMatchObject({ status: 404 });
    await expect(readPolicyEventWorkflow(db, { workspaceId: otherWorkspaceId, userId: ownerId }, [foreign]))
      .rejects.toMatchObject({ status: 404 });

    // Empty refs still authorize and detect availability.
    expect(await readPolicyEventWorkflow(db, owner, [])).toEqual({ available: true, states: {} });

    // Bounded to 100 refs; D1 receives a JSON parameter rather than an IN list.
    const hundred = Array.from({ length: 100 }, (_, index) => ({
      fileId, eventId: `missing-${index}`, position: 1000 + index,
    }));
    hundred[0] = local;
    const bounded = await readPolicyEventWorkflow(db, owner, hundred);
    expect(Object.keys(bounded.states)).toEqual([policyEventWorkflowKey(local.fileId, local.position)]);
    await expect(readPolicyEventWorkflow(db, owner, [
      ...hundred, { fileId, eventId: 'overflow', position: 5000 },
    ])).rejects.toMatchObject({ code: 'invalid' });
    await expect(readPolicyEventWorkflow(db, owner, [
      { fileId: '', eventId: 'x', position: 1 },
    ])).rejects.toMatchObject({ code: 'invalid' });
    await expect(readPolicyEventWorkflow(db, owner, [
      { fileId, eventId: 'x', position: 0 },
    ])).rejects.toMatchObject({ code: 'invalid' });

    // Journal event payloads remain untouched by workflow writes.
    const raw = await db.prepare('SELECT payload_json, provenance_json, event_kind FROM policy_file_event WHERE event_id = ?1')
      .bind(local.eventId).first<Record<string, unknown>>();
    expect(raw).toEqual({
      payload_json: '{"label":"fixture"}', provenance_json: '{"adapter":"workflow-test"}', event_kind: 'added',
    });
  });

  it('bounds history to 20 newest rows while retaining an older assignment', async () => {
    const ref = await seedEvent();
    await assignPolicyEvent(db, ownerOnFile, { ...ref, assigneeUserId: memberId, dueDate: '2027-01-15' });
    for (let cycle = 0; cycle < 15; cycle += 1) {
      await resolvePolicyEvent(db, ownerOnFile, { ...ref, outcome: `Cycle ${cycle}` });
      await reopenPolicyEvent(db, ownerOnFile, ref);
    }
    const state = await readOne(owner, ref);
    expect(state).toMatchObject({
      status: 'open',
      assignee: { userId: memberId, eligible: true },
      backup: null,
      dueDate: '2027-01-15',
      resolved: null,
      historyTruncated: true,
    });
    expect(state?.history).toHaveLength(20);
    expect(state?.history[0]?.action).toBe('reopen');
    expect(state?.history.every(entry => entry.action !== 'assign')).toBe(true);
    const sequences = state?.history.map(entry => entry.sequence) ?? [];
    expect(sequences).toEqual([...sequences].sort((left, right) => right - left));
  }, 30_000);

  it('reports workflow unavailable when the table is missing and rethrows other failures', async () => {
    const missing = new Proxy(db, {
      get(target, property, receiver) {
        if (property === 'prepare') return (sql: string) => {
          if (sql.includes('FROM policy_file_event_workflow')) {
            throw new Error('D1_ERROR: no such table: policy_file_event_workflow: SQLITE_ERROR');
          }
          return target.prepare(sql);
        };
        const value: unknown = Reflect.get(target, property, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as D1Database;
    expect(await readPolicyEventWorkflow(missing, owner, [])).toEqual({ available: false, states: {} });
    expect(await readPolicyEventWorkflow(missing, owner, [{ fileId, eventId: 'x', position: 1 }]))
      .toEqual({ available: false, states: {} });
    await expect(readPolicyEventWorkflow(missing, { workspaceId, userId: outsiderId }, []))
      .rejects.toMatchObject({ status: 404 });

    const broken = new Proxy(db, {
      get(target, property, receiver) {
        if (property === 'prepare') return (sql: string) => {
          if (sql.includes('FROM policy_file_event_workflow')) throw new Error('database unavailable');
          return target.prepare(sql);
        };
        const value: unknown = Reflect.get(target, property, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as D1Database;
    await expect(readPolicyEventWorkflow(broken, owner, [])).rejects.toThrow('database unavailable');
  });
});