import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { tick } from '../services/pipeline-control/tick';
import type { LedgerDb } from '../services/pipeline-control/ledger';
import type { JobFile } from '../services/pipeline-control/registry';
import { startParams, type WorkflowStarter } from '../services/pipeline-control/start';
import { testD1 } from './helpers/d1';

const schema = ['0001_run_ledger', '0002_shadow_observation', '0003_occurrence_dispositions',
  '0004_jobqueue_claims', '0005_cron_ownership', '0006_heartbeat_owner', '0007_occurrences',
  '0008_start_authority', '0009_receipt_attempts', '0010_receipt_deadline']
  .map(name => readFileSync(`services/pipeline-control/migrations/${name}.sql`, 'utf8')).join('\n');

const close: Array<() => void> = [];
function open() {
  const fixture = testD1({ schema });
  close.push(fixture.close);
  return fixture;
}
afterEach(() => { while (close.length) close.pop()?.(); });

const job = (overrides: Partial<JobFile> = {}): JobFile => ({
  id: 'publications.statcan-daily', family: 'DAT-01', collection: 'statcan-daily',
  title: 'Publications: statcan-daily', owner: 'publications', controlPlane: true,
  target: { service: 'civicsignal-stage-publications', binding: 'PUBLICATIONS', workflow: 'civicsignal-stage-publications', class: 'PublicationRefresh' },
  starts: { kind: 'cron', crons: ['15 15 * * *'], timezone: 'UTC' },
  params: { collection: 'statcan-daily' }, maxConcurrency: 4, expectedWindow: { graceMinutes: 60 },
  instance: 'publication-statcan-daily-{scheduledTime}',
  receiptKey: 'weekly/publication-statcan-daily/runs/{instanceId}.json',
  retention: 'content-addressed',
  ...overrides,
});

const at = (iso: string) => Date.parse(iso);

/** A D1 flag write: family rows are upserts so each test states its gates. */
function authority(sqlite: ReturnType<typeof open>['sqlite'], options: {
  starts?: boolean; kill?: boolean; family?: string; familyStarts?: boolean; familyKill?: boolean;
}) {
  sqlite.prepare("UPDATE pipeline_flags SET value = ? WHERE name = 'starts_enabled'").run(options.starts === false ? '0' : '1');
  sqlite.prepare("UPDATE pipeline_flags SET value = ? WHERE name = 'kill_switch'").run(options.kill ? '1' : '0');
  if (options.family !== undefined || options.familyStarts !== undefined || options.familyKill !== undefined) {
    sqlite.prepare(`INSERT INTO family_flags (family, starts_enabled, kill_switch, updated_at) VALUES (?,?,?,?)
      ON CONFLICT(family) DO UPDATE SET starts_enabled = excluded.starts_enabled, kill_switch = excluded.kill_switch, updated_at = excluded.updated_at`)
      .run(options.family ?? 'DAT-01', options.familyStarts === false ? 0 : 1, options.familyKill ? 1 : 0, new Date(0).toISOString());
  }
}

/** In-memory owner Workflow: create throws on an existing id, get is exact. */
function starter() {
  const instances = new Map<string, string>();
  const created: { id: string; params: Record<string, unknown> }[] = [];
  const value: WorkflowStarter & { created: typeof created; instances: typeof instances } = {
    created, instances,
    create: async ({ id, params }) => {
      created.push({ id, params });
      if (instances.has(id)) throw new Error(`Workflow instance "${id}" already exists.`);
      instances.set(id, 'queued');
      return { id, status: async () => ({ status: instances.get(id) ?? 'unknown' }) };
    },
    get: async (id) => {
      if (!instances.has(id)) throw new Error('instance not found: ' + id);
      return { id, status: async () => ({ status: instances.get(id) ?? 'unknown' }) };
    },
  };
  return value;
}

describe('control-plane start path', () => {
  it('starts a permitted occurrence once and a double tick creates nothing twice', async () => {
    const { db, sqlite } = open();
    authority(sqlite, { family: 'DAT-01', familyStarts: true });
    const owner = starter();
    const now = at('2026-12-06T15:20:00Z');
    const first = await tick(db as unknown as LedgerDb, [job()], { now, maxLagMinutes: 10, starters: { PUBLICATIONS: owner } });
    const second = await tick(db as unknown as LedgerDb, [job()], { now: now + 10_000, maxLagMinutes: 10, starters: { PUBLICATIONS: owner } });
    expect(first).toMatchObject({ claimed: 1, started: 1, startReused: 0, startFailed: 0, blocked: 0, observed: 0 });
    expect(second).toMatchObject({ claimed: 0, started: 0, observed: 0 });
    expect(owner.created).toHaveLength(1);
    expect(sqlite.prepare('SELECT status, start_result, workflow_state, reason_code FROM pipeline_runs').get())
      .toEqual({ status: 'started', start_result: 'created', workflow_state: 'queued', reason_code: 'start-created' });
  });

  it('does not start a family whose flag is absent or off', async () => {
    const { db, sqlite } = open();
    authority(sqlite, {});
    const owner = starter();
    const summary = await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10, starters: { PUBLICATIONS: owner } });
    expect(summary).toMatchObject({ started: 0, blocked: 1 });
    expect(owner.created).toHaveLength(0);
    expect(sqlite.prepare('SELECT status, reason_code, verdict FROM pipeline_runs').get())
      .toEqual({ status: 'observed', reason_code: 'family-starts-disabled', verdict: 'observed-not-started' });

    const disabled = open();
    authority(disabled.sqlite, { family: 'DAT-01', familyStarts: false });
    const second = starter();
    await tick(disabled.db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10, starters: { PUBLICATIONS: second } });
    expect(second.created).toHaveLength(0);
    expect(disabled.sqlite.prepare('SELECT reason_code FROM pipeline_runs').get()).toEqual({ reason_code: 'family-starts-disabled' });
  });

  it('stops starts on the global kill switch, and on the family kill switch', async () => {
    const global = open();
    authority(global.sqlite, { kill: true, family: 'DAT-01', familyStarts: true });
    const owner = starter();
    await tick(global.db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10, starters: { PUBLICATIONS: owner } });
    expect(owner.created).toHaveLength(0);
    expect(global.sqlite.prepare('SELECT status, reason_code FROM pipeline_runs').get())
      .toEqual({ status: 'observed', reason_code: 'global-kill-switch' });

    const family = open();
    authority(family.sqlite, { family: 'DAT-01', familyStarts: true, familyKill: true });
    const second = starter();
    await tick(family.db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10, starters: { PUBLICATIONS: second } });
    expect(second.created).toHaveLength(0);
    expect(family.sqlite.prepare('SELECT reason_code FROM pipeline_runs').get()).toEqual({ reason_code: 'family-kill-switch' });
  });

  it('treats an already-existing instance as success only after the exact GET', async () => {
    const { db, sqlite } = open();
    authority(sqlite, { family: 'DAT-01', familyStarts: true });
    const owner = starter();
    const id = 'publication-statcan-daily-' + at('2026-12-06T15:15:00Z');
    owner.instances.set(id, 'running');
    const summary = await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10, starters: { PUBLICATIONS: owner } });
    expect(summary).toMatchObject({ started: 1, startReused: 1, startFailed: 0 });
    expect(owner.created).toHaveLength(1);
    expect(sqlite.prepare('SELECT status, start_result, workflow_state, reason_code, verdict FROM pipeline_runs').get())
      .toEqual({ status: 'started', start_result: 'created', workflow_state: 'running',
        reason_code: 'start-reused-existing-instance', verdict: 'started-existing-instance' });
  });

  it('does not count an ambiguous collision as success when the exact GET fails', async () => {
    const { db, sqlite } = open();
    authority(sqlite, { family: 'DAT-01', familyStarts: true });
    const owner = starter();
    owner.create = async () => { throw new Error('instance already exists'); };
    const summary = await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10, starters: { PUBLICATIONS: owner } });
    expect(summary).toMatchObject({ started: 0, startFailed: 1 });
    expect(sqlite.prepare('SELECT status, start_result, attempts, next_attempt_at FROM pipeline_runs').get())
      .toMatchObject({ status: 'expected', start_result: 'failed', attempts: 1 });
  });

  it('schedules a retry on a create failure instead of leaving the claim stuck', async () => {
    const { db, sqlite } = open();
    authority(sqlite, { family: 'DAT-01', familyStarts: true });
    const owner = starter();
    owner.create = async () => { throw new Error('binding unavailable'); };
    const now = at('2026-12-06T15:20:00Z');
    const summary = await tick(db as unknown as LedgerDb, [job()], { now, maxLagMinutes: 10, starters: { PUBLICATIONS: owner } });
    expect(summary).toMatchObject({ started: 0, startFailed: 1 });
    expect(sqlite.prepare('SELECT status, start_result, attempts, next_attempt_at, worker_id FROM pipeline_runs').get())
      .toEqual({ status: 'expected', start_result: 'failed', attempts: 1, next_attempt_at: now + 1000, worker_id: null });
  });

  it('passes the collection params plus the occurrence time to the owner', () => {
    const expected = at('2026-12-06T15:15:00Z');
    expect(startParams(job(), expected)).toEqual({ collection: 'statcan-daily', scheduledTime: expected });
    // A job whose identity does not carry the time does not inject it.
    expect(startParams(job({ instance: 'publication-statcan-daily-fixed' }), expected)).toEqual({ collection: 'statcan-daily' });
  });

  it('never starts a bulk-lane family whose binding this deploy does not carry', async () => {
    const { db, sqlite } = open();
    authority(sqlite, { family: 'DAT-05', familyStarts: true });
    const owner = starter();
    const bulk = job({ id: 'dat-05.bulk', family: 'DAT-05', collection: 'bulk', owner: 'dat-05',
      target: { service: 'civicsignal-stage-dat-05', binding: 'REFRESH',
        workflow: 'civicsignal-stage-dat-05', class: 'Dat05Refresh' },
      starts: { kind: 'cron', crons: ['0 4 * * MON'], timezone: 'UTC' },
      params: {}, instance: 'dat-05-{scheduledTime}', receiptKey: 'dat-05/runs/{instanceId}.json' });
    const summary = await tick(db as unknown as LedgerDb, [bulk],
      { now: at('2026-12-07T04:05:00Z'), maxLagMinutes: 120, starters: { PARLIAMENT: owner } });
    expect(summary).toMatchObject({ started: 0, blocked: 1, observed: 0 });
    expect(owner.created).toHaveLength(0);
    expect(sqlite.prepare('SELECT status, reason_code, verdict FROM pipeline_runs').get())
      .toEqual({ status: 'observed', reason_code: 'no-start-binding', verdict: 'observed-not-started' });
  });

  it('keeps the next family in shadow: gate closed means no start even with its binding', async () => {
    const { db, sqlite } = open();
    authority(sqlite, {}); // master gate on, no family row for committee-senate
    const owner = starter();
    const committee = job({
      id: 'committee-senate.discovery', family: 'committee-senate', collection: 'discovery', owner: 'committee-senate',
      target: { service: 'civicsignal-stage-committee-senate', binding: 'DISCOVERY',
        workflow: 'civicsignal-stage-committee-senate', class: 'SenateCommitteeDiscovery' },
      starts: { kind: 'cron', crons: ['30 17 * * SAT'], timezone: 'UTC' },
      params: {}, instance: 'committee-senate-{scheduledTime}',
      receiptKey: 'weekly/committee-senate/runs/{instanceId}.json',
    });
    const summary = await tick(db as unknown as LedgerDb, [committee],
      { now: at('2026-12-05T17:35:00Z'), maxLagMinutes: 60, starters: { DISCOVERY: owner } });
    expect(summary).toMatchObject({ started: 0, blocked: 1 });
    expect(owner.created).toHaveLength(0);
    expect(sqlite.prepare('SELECT status, reason_code, verdict FROM pipeline_runs').get())
      .toEqual({ status: 'observed', reason_code: 'family-starts-disabled', verdict: 'observed-not-started' });
  });

  it('starts a parliament occurrence through its own binding with the owner payload', async () => {
    const { db, sqlite } = open();
    authority(sqlite, { family: 'parliament', familyStarts: true });
    const owner = starter();
    const parliament = job({
      id: 'parliament.refresh', family: 'parliament', collection: 'refresh', owner: 'parliament',
      target: { service: 'civicsignal-stage-parliament', binding: 'PARLIAMENT',
        workflow: 'civicsignal-stage-parliament', class: 'ParliamentRefresh' },
      starts: { kind: 'cron', crons: ['0 13 * * SAT'], timezone: 'UTC' },
      params: {}, instance: 'parliament-{scheduledTime}',
      receiptKey: 'weekly/parliament/runs/{instanceId}.json',
    });
    const minute = at('2026-12-05T13:00:00Z');
    const summary = await tick(db as unknown as LedgerDb, [parliament],
      { now: at('2026-12-05T13:05:00Z'), maxLagMinutes: 30, starters: { PARLIAMENT: owner } });
    expect(summary).toMatchObject({ started: 1, blocked: 0 });
    expect(owner.created).toEqual([{ id: `parliament-${minute}`, params: { scheduledTime: minute } }]);
    expect(sqlite.prepare('SELECT status, start_result, reason_code FROM pipeline_runs').get())
      .toEqual({ status: 'started', start_result: 'created', reason_code: 'start-created' });
  });

  it('starts a coordinator-shaped consultations occurrence through its own binding', async () => {
    const { db, sqlite } = open();
    authority(sqlite, { family: 'REG-05', familyStarts: true });
    const owner = starter();
    const consultations = job({
      id: 'daily.consultations', family: 'REG-05', collection: 'refresh', owner: 'consultations',
      target: { service: 'civicsignal-stage-consultations', binding: 'CONSULTATIONS',
        workflow: 'civicsignal-stage-consultations', class: 'ConsultationsRefresh' },
      starts: { kind: 'coordinator', coordinator: 'civicsignal-stage-daily', parent: 'DailyRefresh', cron: '15 15 * * *' },
      params: { scheduledTime: 'inherited-from-parent' },
      instance: 'consultations-{scheduledTime}', receiptKey: 'consultations/runs/{instanceId}.json',
    });
    const minute = at('2026-12-06T15:15:00Z');
    const summary = await tick(db as unknown as LedgerDb, [consultations],
      { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10, starters: { CONSULTATIONS: owner } });
    expect(summary).toMatchObject({ started: 1, startReused: 0, blocked: 0 });
    // The non-aligned parent time is not a convention: the occurrence is the
    // scheduled minute and the id keeps the workflow's own pattern.
    expect(owner.created).toEqual([{ id: `consultations-${minute}`, params: { scheduledTime: minute } }]);
    expect(sqlite.prepare('SELECT status, start_result, reason_code FROM pipeline_runs').get())
      .toEqual({ status: 'started', start_result: 'created', reason_code: 'start-created' });
  });
});
