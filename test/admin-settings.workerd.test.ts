import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { applyHomeAuthMigrations } from './helpers/home-migrations';
import { createRuntimeSettings, readSourceLaneSettings, maskSecrets } from '../src/admin/settings.server';
import {
  DEFAULT_BRIEF_SHARE_DEFAULTS,
  DEFAULT_FEATURE_GATE_SETTINGS,
  DEFAULT_NOTIFICATION_POLICY,
  DEFAULT_RUNTIME_SETTINGS,
  UNCONFIGURED_QUALIFICATION_EXPECTATION,
  validateRuntimeSettings,
  previewSettings,
  computeFreshnessThresholds,
  type FeatureGatePlatformSettings,
  type NotificationPolicy,
  type QualificationExpectation,
  type RuntimeSettingIdentity,
  type RuntimeSettingValue,
  type WorkspaceFeatureGateOverrides,
} from '../src/admin/settings';

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('admin runtime settings in local Workerd D1', () => {
  let worker: Miniflare;
  let database: D1Database;
  let settings: ReturnType<typeof createRuntimeSettings>;

  beforeAll(async () => {
    const name = 'admin-settings-workerd-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(database);
    settings = createRuntimeSettings(database);
  });

  beforeEach(async () => {
    // Reset settings table to defaults (empty = defaults apply)
    // Do NOT delete from runtime_setting_audit - it's append-only
    await database.prepare('DELETE FROM runtime_setting').run();
  });

  afterAll(async () => { await worker?.dispose(); });

  it('getEffective returns defaults matching current constants when store is empty', async () => {
    const effective = await settings.getEffective();
    expect(effective.schemaVersion).toBe(DEFAULT_RUNTIME_SETTINGS.schemaVersion);
    expect(effective.sourceLanes.length).toBe(DEFAULT_RUNTIME_SETTINGS.sourceLanes.length);
    // Spot-check a few known lanes against DEFAULT_CADENCE_MINUTES / DEFAULT_GRACE_MINUTES
    const gazette = effective.sourceLanes.find(l => l.id === 'gazette.refresh');
    expect(gazette).toBeDefined();
    expect(gazette!.cadenceMinutes).toBe(10080);
    expect(gazette!.graceMinutes).toBe(240);
    expect(gazette!.languages).toEqual(['en', 'fr']);
    expect(gazette!.enabled).toBe(true);
    expect(gazette!.paused).toBe(false);

    const dailyHouse = effective.sourceLanes.find(l => l.id === 'daily.house');
    expect(dailyHouse).toBeDefined();
    expect(dailyHouse!.cadenceMinutes).toBe(1440);
    expect(dailyHouse!.graceMinutes).toBe(90);

    const chamberHouse = effective.sourceLanes.find(l => l.id === 'chamber-agenda.house');
    expect(chamberHouse).toBeDefined();
    expect(chamberHouse!.cadenceMinutes).toBe(720); // twice daily
    expect(chamberHouse!.graceMinutes).toBe(120);
  });

  it('validateRuntimeSettings rejects invalid cadence/grace/unknown key/start key', () => {
    // cadenceMinutes < 5
    const badCadence = { ...DEFAULT_RUNTIME_SETTINGS, sourceLanes: [{ ...DEFAULT_RUNTIME_SETTINGS.sourceLanes[0], cadenceMinutes: 3 }] };
    expect(validateRuntimeSettings(badCadence).valid).toBe(false);

    // graceMinutes < 0
    const badGrace = { ...DEFAULT_RUNTIME_SETTINGS, sourceLanes: [{ ...DEFAULT_RUNTIME_SETTINGS.sourceLanes[0], graceMinutes: -1 }] };
    expect(validateRuntimeSettings(badGrace).valid).toBe(false);

    // unknown lane id
    const unknownLane = { ...DEFAULT_RUNTIME_SETTINGS, sourceLanes: [{ ...DEFAULT_RUNTIME_SETTINGS.sourceLanes[0], id: 'unknown.lane' }] };
    expect(validateRuntimeSettings(unknownLane).valid).toBe(false);

    // duplicate lane id
    const dupLane = { ...DEFAULT_RUNTIME_SETTINGS, sourceLanes: [DEFAULT_RUNTIME_SETTINGS.sourceLanes[0], DEFAULT_RUNTIME_SETTINGS.sourceLanes[0]] };
    expect(validateRuntimeSettings(dupLane).valid).toBe(false);

    // start/deploy/pipeline.start style keys rejected
    const startKey = { ...DEFAULT_RUNTIME_SETTINGS, sourceLanes: [{ ...DEFAULT_RUNTIME_SETTINGS.sourceLanes[0], id: 'start' }] };
    expect(validateRuntimeSettings(startKey).valid).toBe(false);
    const deployKey = { ...DEFAULT_RUNTIME_SETTINGS, sourceLanes: [{ ...DEFAULT_RUNTIME_SETTINGS.sourceLanes[0], id: 'deploy' }] };
    expect(validateRuntimeSettings(deployKey).valid).toBe(false);
    const pipelineStartKey = { ...DEFAULT_RUNTIME_SETTINGS, sourceLanes: [{ ...DEFAULT_RUNTIME_SETTINGS.sourceLanes[0], id: 'pipeline.start' }] };
    expect(validateRuntimeSettings(pipelineStartKey).valid).toBe(false);
    const startPrefix = { ...DEFAULT_RUNTIME_SETTINGS, sourceLanes: [{ ...DEFAULT_RUNTIME_SETTINGS.sourceLanes[0], id: 'start.something' }] };
    expect(validateRuntimeSettings(startPrefix).valid).toBe(false);
    const deployPrefix = { ...DEFAULT_RUNTIME_SETTINGS, sourceLanes: [{ ...DEFAULT_RUNTIME_SETTINGS.sourceLanes[0], id: 'deploy.something' }] };
    expect(validateRuntimeSettings(deployPrefix).valid).toBe(false);

    // empty languages
    const emptyLangs = { ...DEFAULT_RUNTIME_SETTINGS, sourceLanes: [{ ...DEFAULT_RUNTIME_SETTINGS.sourceLanes[0], languages: [] }] };
    expect(validateRuntimeSettings(emptyLangs).valid).toBe(false);

    // invalid language
    const badLang = { ...DEFAULT_RUNTIME_SETTINGS, sourceLanes: [{ ...DEFAULT_RUNTIME_SETTINGS.sourceLanes[0], languages: ['en', 'es'] as any }] };
    expect(validateRuntimeSettings(badLang).valid).toBe(false);
  });

  it('apply bumps version and appends audit row', async () => {
    const patch = {
      sourceLanes: [
        { ...DEFAULT_RUNTIME_SETTINGS.sourceLanes.find(l => l.id === 'gazette.refresh')!, cadenceMinutes: 5000 },
      ],
    };
    const result = await settings.apply('admin-user', patch, { expectedVersion: 1, reason: 'Adjust gazette cadence' });
    expect(result).toEqual({ version: 2, changed: true });

    const effective = await settings.getEffective();
    const gazette = effective.sourceLanes.find(l => l.id === 'gazette.refresh');
    expect(gazette!.cadenceMinutes).toBe(5000);

    const audit = await settings.listAudit({ key: 'gazette.refresh' });
    expect(audit.length).toBeGreaterThanOrEqual(1);
    const latest = audit[0];
    expect(latest).toMatchObject({
      key: 'gazette.refresh',
      action: 'setting.changed',
      actorUserId: 'admin-user',
      reason: 'Adjust gazette cadence',
      version: 2,
      before: expect.objectContaining({ cadenceMinutes: 10080 }),
      after: expect.objectContaining({ cadenceMinutes: 5000 }),
    });
    const storedIdentity = await database.prepare(`SELECT setting_group, scope_type, scope_id, document_key
      FROM runtime_setting WHERE key = 'gazette.refresh'`).first();
    expect(storedIdentity).toEqual({
      setting_group: 'source-lane', scope_type: 'platform', scope_id: 'platform', document_key: 'gazette.refresh',
    });
  });

  it('stale expectedVersion returns 409 conflict', async () => {
    const auditBefore = await settings.listAudit({ key: 'gazette.refresh' });
    // First apply succeeds
    await settings.apply('admin-user', { sourceLanes: [{ ...DEFAULT_RUNTIME_SETTINGS.sourceLanes.find(l => l.id === 'gazette.refresh')!, cadenceMinutes: 5000 }] }, { expectedVersion: 1, reason: 'First change' });
    const auditAfterFirstApply = await settings.listAudit({ key: 'gazette.refresh' });
    expect(auditAfterFirstApply).toHaveLength(auditBefore.length + 1);
    // Second apply with same expectedVersion should fail
    await expect(settings.apply('admin-user', { sourceLanes: [{ ...DEFAULT_RUNTIME_SETTINGS.sourceLanes.find(l => l.id === 'gazette.refresh')!, cadenceMinutes: 6000 }] }, { expectedVersion: 1, reason: 'Stale retry' }))
      .rejects.toMatchObject({ code: 'stale-version', status: 409 });
    // Version should still be 2
    const effective = await settings.getEffective();
    const gazette = effective.sourceLanes.find(l => l.id === 'gazette.refresh');
    expect(gazette!.cadenceMinutes).toBe(5000);
    const audit = await settings.listAudit({ key: 'gazette.refresh' });
    expect(audit).toHaveLength(auditAfterFirstApply.length); // stale write adds no audit row
  });

  it('rollback restores prior value and audits setting.rolled-back', async () => {
    const auditBefore = await settings.listAudit({ key: 'gazette.refresh' });
    const rollbackReason = `Rollback cadence ${crypto.randomUUID()}`;
    // Apply a change
    await settings.apply('admin-user', { sourceLanes: [{ ...DEFAULT_RUNTIME_SETTINGS.sourceLanes.find(l => l.id === 'gazette.refresh')!, cadenceMinutes: 5000 }] }, { expectedVersion: 1, reason: 'Change cadence' });
    // Rollback to version 1 (the original default)
    const result = await settings.rollback('admin-user', { key: 'gazette.refresh', toVersion: 1, expectedVersion: 2, reason: rollbackReason });
    expect(result).toEqual({ version: 3, changed: true });

    const effective = await settings.getEffective();
    const gazette = effective.sourceLanes.find(l => l.id === 'gazette.refresh');
    expect(gazette!.cadenceMinutes).toBe(10080); // back to default

    const audit = await settings.listAudit({ key: 'gazette.refresh' });
    expect(audit).toHaveLength(auditBefore.length + 2);
    const rollbackEntry = audit.find(a => a.action === 'setting.rolled-back' && a.reason === rollbackReason);
    expect(rollbackEntry).toBeDefined();
    expect(rollbackEntry!.version).toBe(3);
    expect(rollbackEntry!.after).toMatchObject({ cadenceMinutes: 10080 });

    const auditAfterRollback = audit.length;
    const retry = await settings.rollback('admin-user', { key: 'gazette.refresh', toVersion: 1, expectedVersion: 3, reason: 'Retry completed rollback' });
    expect(retry).toEqual({ version: 3, changed: false });
    expect(await settings.listAudit({ key: 'gazette.refresh' })).toHaveLength(auditAfterRollback);
  });

  it('rollback no-op if value already equal', async () => {
    // No changes applied, current is still default (version 1)
    const beforeAuditCount = (await settings.listAudit({ key: 'gazette.refresh' })).length;
    const result = await settings.rollback('admin-user', { key: 'gazette.refresh', toVersion: 1, expectedVersion: 1, reason: 'No-op rollback' });
    expect(result).toEqual({ version: 1, changed: false });
    const afterAuditCount = (await settings.listAudit({ key: 'gazette.refresh' })).length;
    expect(afterAuditCount).toBe(beforeAuditCount); // no new audit row for no-op
  });

  it('audit UPDATE and DELETE are rejected by triggers', async () => {
    // First create an audit entry
    await settings.apply('admin-user', { sourceLanes: [{ ...DEFAULT_RUNTIME_SETTINGS.sourceLanes.find(l => l.id === 'gazette.refresh')!, cadenceMinutes: 5000 }] }, { expectedVersion: 1, reason: 'Change' });
    const audit = await settings.listAudit({ key: 'gazette.refresh' });
    const auditId = audit[0].id;

    // Attempt UPDATE
    await expect(database.prepare('UPDATE runtime_setting_audit SET reason = ? WHERE id = ?').bind('tampered', auditId).run())
      .rejects.toThrow(/append-only/i);
    // Attempt DELETE
    await expect(database.prepare('DELETE FROM runtime_setting_audit WHERE id = ?').bind(auditId).run())
      .rejects.toThrow(/append-only/i);
  });

  it('getEffective and listAudit never contain secret-like values', async () => {
    // Apply a normal change
    await settings.apply('admin-user', { sourceLanes: [{ ...DEFAULT_RUNTIME_SETTINGS.sourceLanes.find(l => l.id === 'gazette.refresh')!, cadenceMinutes: 5000 }] }, { expectedVersion: 1, reason: 'Change' });
    const effective = await settings.getEffective();
    const gazette = effective.sourceLanes.find(l => l.id === 'gazette.refresh');
    // No secret-like keys in the lane object
    expect(gazette).not.toHaveProperty('secret');
    expect(gazette).not.toHaveProperty('token');
    expect(gazette).not.toHaveProperty('key');
    expect(gazette).not.toHaveProperty('credential');

    const audit = await settings.listAudit({ key: 'gazette.refresh' });
    expect(audit[0].before).not.toHaveProperty('secret');
    expect(audit[0].after).not.toHaveProperty('secret');
  });

  it('two concurrent apply attempts with same expectedVersion leave exactly one success', async () => {
    // Simulate two concurrent callers reading version 1, both trying to apply
    const patch1 = { sourceLanes: [{ ...DEFAULT_RUNTIME_SETTINGS.sourceLanes.find(l => l.id === 'gazette.refresh')!, cadenceMinutes: 5000 }] };
    const patch2 = { sourceLanes: [{ ...DEFAULT_RUNTIME_SETTINGS.sourceLanes.find(l => l.id === 'gazette.refresh')!, cadenceMinutes: 6000 }] };

    const auditBefore = await settings.listAudit({ key: 'gazette.refresh' });
    const attempts = await Promise.allSettled([
      settings.apply('user1', patch1, { expectedVersion: 1, reason: 'Concurrent first' }),
      settings.apply('user2', patch2, { expectedVersion: 1, reason: 'Concurrent second' }),
    ]);
    expect(attempts.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = attempts.find(result => result.status === 'rejected');
    expect(rejected).toMatchObject({ status: 'rejected', reason: { code: 'stale-version', status: 409 } });

    // Exactly one new audit entry; the failed attempt leaves no trace.
    const audit = await settings.listAudit({ key: 'gazette.refresh' });
    expect(audit).toHaveLength(auditBefore.length + 1);
    const winner = audit.find(entry => entry.reason === 'Concurrent first' || entry.reason === 'Concurrent second');
    expect(winner).toBeDefined();
    expect(winner!.actorUserId).toBe(attempts[0].status === 'fulfilled' ? 'user1' : 'user2');
    expect(winner!.after).toMatchObject({ cadenceMinutes: attempts[0].status === 'fulfilled' ? 5000 : 6000 });
  });

  it('multi-lane stale conflict rolls back every lane write and audit', async () => {
    const gazette = DEFAULT_RUNTIME_SETTINGS.sourceLanes.find(l => l.id === 'gazette.refresh')!;
    const daily = DEFAULT_RUNTIME_SETTINGS.sourceLanes.find(l => l.id === 'daily.house')!;
    await settings.apply('admin-user', { sourceLanes: [{ ...daily, cadenceMinutes: 1500 }] }, { expectedVersion: 1, reason: 'Seed stale lane' });

    const gazetteAuditBefore = await settings.listAudit({ key: gazette.id });
    await expect(settings.apply('admin-user', {
      sourceLanes: [
        { ...gazette, cadenceMinutes: 6000 },
        { ...daily, cadenceMinutes: 1600 },
      ],
    }, { expectedVersion: 1, reason: 'Mixed version batch' }))
      .rejects.toMatchObject({ code: 'stale-version', status: 409 });

    const effective = await settings.getEffective();
    expect(effective.sourceLanes.find(lane => lane.id === gazette.id)!.cadenceMinutes).toBe(gazette.cadenceMinutes);
    expect(effective.sourceLanes.find(lane => lane.id === daily.id)!.cadenceMinutes).toBe(1500);
    expect(await settings.listAudit({ key: gazette.id })).toHaveLength(gazetteAuditBefore.length);
    expect(await settings.listAudit({ key: daily.id })).toHaveLength(1);
  });

  it('stale rollback cannot overwrite a newer value or append a rollback audit', async () => {
    const lane = DEFAULT_RUNTIME_SETTINGS.sourceLanes.find(l => l.id === 'hansard.house')!;
    const first = await settings.apply('page-admin', {
      sourceLanes: [{ ...lane, cadenceMinutes: 8000 }],
    }, { expectedVersion: 1, reason: 'Page loaded version 2' });
    expect(first.version).toBe(2);
    const pageExpectedVersion = first.version;

    const newer = await settings.apply('other-admin', {
      sourceLanes: [{ ...lane, cadenceMinutes: 9000 }],
    }, { expectedVersion: pageExpectedVersion, reason: 'Concurrent update to version 3' });
    expect(newer.version).toBe(3);

    const auditBeforeRollback = await settings.listAudit({ key: lane.id });
    const staleReason = `Stale rollback ${crypto.randomUUID()}`;
    await expect(settings.rollback('page-admin', {
      key: lane.id,
      toVersion: 1,
      expectedVersion: pageExpectedVersion,
      reason: staleReason,
    })).rejects.toMatchObject({ code: 'stale-version', status: 409 });

    const effective = await settings.getEffective();
    expect(effective.sourceLanes.find(current => current.id === lane.id)!.cadenceMinutes).toBe(9000);
    const auditAfterRollback = await settings.listAudit({ key: lane.id });
    expect(auditAfterRollback).toHaveLength(auditBeforeRollback.length);
    expect(auditAfterRollback.some(entry => entry.action === 'setting.rolled-back' && entry.reason === staleReason)).toBe(false);
  });

  it('preview returns validated diff with no writes', async () => {
    const effective = await settings.getEffective();
    const patch = { sourceLanes: [{ ...effective.sourceLanes.find(l => l.id === 'gazette.refresh')!, cadenceMinutes: 5000 }] };
    const preview = await settings.preview(patch);
    if (!preview.valid) throw new Error(`Expected a valid preview, got: ${preview.errors.join('; ')}`);
    expect(preview.diff.length).toBe(1);
    expect(preview.diff[0]).toMatchObject({ laneId: 'gazette.refresh', field: 'cadenceMinutes', from: 10080, to: 5000 });
    expect(preview.preview.sourceLanes.find(l => l.id === 'gazette.refresh')!.cadenceMinutes).toBe(5000);
    // Actual store unchanged
    const after = await settings.getEffective();
    expect(after.sourceLanes.find(l => l.id === 'gazette.refresh')!.cadenceMinutes).toBe(10080);
  });

  it('maskSecrets throws on secret-like key paths', () => {
    expect(() => maskSecrets({}, 'api.secret')).toThrow(/secret/);
    expect(() => maskSecrets({}, 'token')).toThrow(/secret/);
    expect(() => maskSecrets({}, 'api.key')).toThrow(/secret/);
    expect(() => maskSecrets({}, 'credential')).toThrow(/secret/);
    expect(() => maskSecrets({}, 'SECRET_KEY')).toThrow(/secret/);
    // Non-secret paths should not throw
    expect(() => maskSecrets({}, 'gazette.refresh')).not.toThrow();
    expect(() => maskSecrets({}, 'cadenceMinutes')).not.toThrow();
  });

  it('computeFreshnessThresholds derives correct ms from cadence/grace', () => {
    const lane = DEFAULT_RUNTIME_SETTINGS.sourceLanes.find(l => l.id === 'gazette.refresh')!;
    const thresholds = computeFreshnessThresholds(lane);
    expect(thresholds.verifiedCutoffMs).toBe(240 * 60_000);
    expect(thresholds.lateThresholdMs).toBe((10080 + 240) * 60_000);
    expect(thresholds.gapThresholdMs).toBe((2 * 10080 + 240) * 60_000);
  });

  it('readSourceLaneSettings returns lane or undefined', () => {
    const lane = readSourceLaneSettings(DEFAULT_RUNTIME_SETTINGS, 'gazette.refresh');
    expect(lane).toBeDefined();
    expect(lane!.id).toBe('gazette.refresh');
    expect(readSourceLaneSettings(DEFAULT_RUNTIME_SETTINGS, 'unknown.lane')).toBeUndefined();
  });

  it('typed feature-gate, workspace override, brief, notification and qualification documents validate in D1', async () => {
    const platformGate = { group: 'feature-gates', scope: { type: 'platform' }, key: 'policy' } as const;
    const workspaceGate = { group: 'feature-gates', scope: { type: 'workspace', workspaceId: `workspace-${crypto.randomUUID()}` }, key: 'overrides' } as const;
    const briefDefaults = { group: 'brief-sharing', scope: { type: 'workspace', workspaceId: `workspace-${crypto.randomUUID()}` }, key: 'defaults' } as const;
    const notifications = { group: 'notifications', scope: { type: 'platform' }, key: 'policy' } as const;
    const qualification = {
      group: 'qualification',
      scope: { type: 'qualification', sourceId: 'gazette', jobId: 'gazette.refresh', partition: 'part-i', language: 'en' },
      key: 'expectation',
    } as const;

    const gate = await settings.previewDocument(platformGate, {
      ...DEFAULT_FEATURE_GATE_SETTINGS,
      killSwitch: ['workspace.brief_ai'] as FeatureGatePlatformSettings['killSwitch'],
    });
    const workspace = await settings.previewDocument(workspaceGate, {
      plan: 'enterprise',
      features: { 'workspace.brief_ai': false },
    } satisfies WorkspaceFeatureGateOverrides);
    const brief = await settings.previewDocument(briefDefaults, { lifetimeDays: 30 });
    const notification = await settings.previewDocument(notifications, {
      ...DEFAULT_NOTIFICATION_POLICY,
      allowedUrgentEventClasses: ['meeting.moved', 'deadline.shortened'],
      dailyCap: 8,
      quietHours: { startLocalTime: '21:00', endLocalTime: '07:00', timeZone: 'America/Toronto' },
    } satisfies NotificationPolicy);
    const qualified = await settings.previewDocument(qualification, {
      configurationStatus: 'configured', expectedSchedule: '0 15 * * SAT', timeZone: 'UTC',
      graceMinutes: 240, lateAfterMinutes: 240, gapAfterMinutes: 10200,
      owner: 'gazette', evidence: 'services/pipeline-control/jobs/gazette.refresh.json',
      rationale: 'Seed schedule from the local registry; not the installed scheduler.',
      effectiveAt: '2026-12-16T00:00:00Z',
    } satisfies QualificationExpectation);

    expect(gate.valid && workspace.valid && brief.valid && notification.valid && qualified.valid).toBe(true);
    expect((await settings.getDocument({ group: 'brief-sharing', scope: { type: 'platform' }, key: 'defaults' })).value)
      .toEqual(DEFAULT_BRIEF_SHARE_DEFAULTS);

    const invalidGate = await settings.previewDocument(platformGate, {
      ...DEFAULT_FEATURE_GATE_SETTINGS,
      planEntitlements: { 'workspace.not-a-feature': { free: true } },
    } as unknown as FeatureGatePlatformSettings);
    const invalidBrief = await settings.previewDocument(briefDefaults, { lifetimeDays: 14 } as never);
    const invalidNotification = await settings.previewDocument(notifications, {
      ...DEFAULT_NOTIFICATION_POLICY,
      quietHours: { startLocalTime: '21:00', endLocalTime: null, timeZone: null },
    } as NotificationPolicy);
    const invalidQualification = await settings.previewDocument(qualification, {
      configurationStatus: 'configured', expectedSchedule: '90 99 * * FUNDAY', timeZone: 'Not/A_Timezone',
      graceMinutes: 240, lateAfterMinutes: 200, gapAfterMinutes: 180,
      owner: 'gazette', evidence: 'local registry', rationale: 'Invalid threshold ordering.',
      effectiveAt: '2026-12-16T00:00:00Z',
    } as QualificationExpectation);
    expect(invalidGate.valid).toBe(false);
    expect(invalidBrief.valid).toBe(false);
    expect(invalidNotification.valid).toBe(false);
    expect(invalidQualification.valid).toBe(false);
  });

  it('preview is no-write and per-document versions isolate workspaces', async () => {
    const workspaceA = `workspace-a-${crypto.randomUUID()}`;
    const workspaceB = `workspace-b-${crypto.randomUUID()}`;
    const identityA = { group: 'feature-gates', scope: { type: 'workspace', workspaceId: workspaceA }, key: 'overrides' } as const;
    const identityB = { group: 'feature-gates', scope: { type: 'workspace', workspaceId: workspaceB }, key: 'overrides' } as const;
    const candidate = { features: { 'workspace.brief_ai': false } } satisfies WorkspaceFeatureGateOverrides;

    const preview = await settings.previewDocument(identityA, candidate);
    expect(preview).toMatchObject({ valid: true, version: 1 });
    expect(await settings.getDocument(identityA)).toMatchObject({ version: 1, persisted: false, value: {} });
    expect(await settings.getDocument(identityB)).toMatchObject({ version: 1, persisted: false, value: {} });

    const resultA = await settings.applyDocument('admin-a', identityA, candidate, { expectedVersion: 1, reason: 'Workspace-specific gate test' });
    const resultB = await settings.applyDocument('admin-b', identityB, candidate, { expectedVersion: 1, reason: 'Independent workspace gate test' });
    expect(resultA).toEqual({ version: 2, changed: true });
    expect(resultB).toEqual({ version: 2, changed: true });
    expect(await settings.getDocument(identityA)).toMatchObject({ version: 2, persisted: true, value: candidate });
    expect(await settings.getDocument(identityB)).toMatchObject({ version: 2, persisted: true, value: candidate });

    const historyBefore = await settings.listDocumentAudit(identityA);
    await expect(settings.applyDocument('stale-admin', identityA, { features: { 'workspace.brief_ai': true } }, {
      expectedVersion: 1, reason: 'Stale workspace change',
    })).rejects.toMatchObject({ code: 'stale-version', status: 409 });
    expect(await settings.listDocumentAudit(identityA)).toHaveLength(historyBefore.length);

    const platform = await settings.getDocument({ group: 'feature-gates', scope: { type: 'platform' }, key: 'policy' });
    expect(platform.value).toEqual(DEFAULT_FEATURE_GATE_SETTINGS);
    expect(platform.version).toBe(1);

    const concurrentIdentity = {
      group: 'feature-gates', scope: { type: 'workspace', workspaceId: `race-${crypto.randomUUID()}` }, key: 'overrides',
    } as const;
    const races = await Promise.allSettled([
      settings.applyDocument('race-a', concurrentIdentity, { features: { 'workspace.brief_ai': false } }, {
        expectedVersion: 1, reason: 'Concurrent policy A',
      }),
      settings.applyDocument('race-b', concurrentIdentity, { features: { 'workspace.brief_ai': true } }, {
        expectedVersion: 1, reason: 'Concurrent policy B',
      }),
    ]);
    expect(races.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(races.filter(result => result.status === 'rejected')).toMatchObject([
      { reason: { code: 'stale-version', status: 409 } },
    ]);
    expect(await settings.listDocumentAudit(concurrentIdentity)).toHaveLength(1);
  });

  it('uses a supplied legacy gate seed only when the scoped document has no persisted override', async () => {
    const identity = {
      group: 'feature-gates', scope: { type: 'workspace', workspaceId: `seed-${crypto.randomUUID()}` }, key: 'overrides',
    } as const;
    const environmentSeed: WorkspaceFeatureGateOverrides = {
      plan: 'metered', features: { 'workspace.brief_ai': false },
    };
    expect(await settings.getDocument(identity, { seed: environmentSeed })).toMatchObject({
      value: environmentSeed, version: 1, persisted: false,
    });
    await settings.applyDocument('seed-admin', identity, {
      plan: 'enterprise', features: { 'workspace.brief_ai': true },
    }, { expectedVersion: 1, reason: 'Persisted override takes precedence', seed: environmentSeed });
    expect(await settings.getDocument(identity, { seed: environmentSeed })).toMatchObject({
      value: { plan: 'enterprise', features: { 'workspace.brief_ai': true } }, persisted: true,
    });
    await settings.rollbackDocument('seed-rollback', identity, {
      toVersion: 1, expectedVersion: 2, reason: 'Restore legacy environment seed', seed: environmentSeed,
    });
    expect(await settings.getDocument(identity, { seed: environmentSeed })).toMatchObject({
      value: environmentSeed, version: 3, persisted: true,
    });
  });

  it('audits policy apply and rollback with actor/reason; no-op adds no history', async () => {
    const identity = { group: 'brief-sharing', scope: { type: 'workspace', workspaceId: `share-${crypto.randomUUID()}` }, key: 'defaults' } as const;
    const initial = await settings.getDocument(identity);
    expect(initial.value).toEqual({ lifetimeDays: 7 });
    const apply = await settings.applyDocument('brief-admin', identity, { lifetimeDays: 30 }, {
      expectedVersion: 1, reason: 'Use the existing longer share lifetime for this workspace',
    });
    expect(apply).toEqual({ version: 2, changed: true });
    const appliedHistory = await settings.listDocumentAudit(identity);
    expect(appliedHistory[0]).toMatchObject({
      action: 'setting.changed', actorUserId: 'brief-admin',
      reason: 'Use the existing longer share lifetime for this workspace', version: 2,
      before: { lifetimeDays: 7 }, after: { lifetimeDays: 30 },
    });

    const rollback = await settings.rollbackDocument('rollback-admin', identity, {
      toVersion: 1, expectedVersion: 2, reason: 'Restore the seven-day default',
    });
    expect(rollback).toEqual({ version: 3, changed: true });
    const history = await settings.listDocumentAudit(identity);
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({
      action: 'setting.rolled-back', actorUserId: 'rollback-admin',
      reason: 'Restore the seven-day default', version: 3, after: { lifetimeDays: 7 },
    });
    expect(await settings.applyDocument('brief-admin', identity, { lifetimeDays: 7 }, {
      expectedVersion: 3, reason: 'No-op',
    })).toEqual({ version: 3, changed: false });
    expect(await settings.listDocumentAudit(identity)).toHaveLength(2);
  });

  it('shared D1 preview, CAS, audit and rollback contract applies to every new policy group', async () => {
    async function exercise<I extends RuntimeSettingIdentity>(
      identity: I,
      candidate: RuntimeSettingValue<I>,
      staleCandidate: RuntimeSettingValue<I>,
      label: string,
    ) {
      const historyBefore = await settings.listDocumentAudit(identity);
      const preview = await settings.previewDocument(identity, candidate);
      expect(preview.valid, `${label} preview`).toBe(true);
      expect(await settings.getDocument(identity)).toMatchObject({ version: 1, persisted: false });

      await expect(settings.applyDocument(`${label}-admin`, identity, candidate, {
        expectedVersion: 1, reason: `${label} policy change`,
      })).resolves.toEqual({ version: 2, changed: true });
      await expect(settings.applyDocument(`${label}-stale`, identity, staleCandidate, {
        expectedVersion: 1, reason: `${label} stale attempt`,
      })).rejects.toMatchObject({ code: 'stale-version', status: 409 });
      const afterStale = await settings.listDocumentAudit(identity);
      expect(afterStale).toHaveLength(historyBefore.length + 1);
      expect(afterStale[0]).toMatchObject({ actorUserId: `${label}-admin`, reason: `${label} policy change` });

      await expect(settings.rollbackDocument(`${label}-rollback`, identity, {
        toVersion: 1, expectedVersion: 2, reason: `${label} rollback`,
      })).resolves.toEqual({ version: 3, changed: true });
      const historyAfterRollback = await settings.listDocumentAudit(identity);
      expect(historyAfterRollback).toHaveLength(historyBefore.length + 2);
      expect(historyAfterRollback[0]).toMatchObject({
        action: 'setting.rolled-back', actorUserId: `${label}-rollback`, reason: `${label} rollback`, version: 3,
      });
    }

    await exercise(
      { group: 'feature-gates', scope: { type: 'platform' }, key: 'policy' },
      { ...DEFAULT_FEATURE_GATE_SETTINGS, plan: 'metered' },
      { ...DEFAULT_FEATURE_GATE_SETTINGS, plan: 'enterprise' },
      'feature-gate',
    );
    await exercise(
      { group: 'brief-sharing', scope: { type: 'platform' }, key: 'defaults' },
      { lifetimeDays: 30 }, { lifetimeDays: 7 }, 'brief-default',
    );
    await exercise(
      { group: 'notifications', scope: { type: 'platform' }, key: 'policy' },
      { ...DEFAULT_NOTIFICATION_POLICY, allowedUrgentEventClasses: ['meeting.cancelled'], dailyCap: 4 },
      { ...DEFAULT_NOTIFICATION_POLICY, allowedUrgentEventClasses: ['deadline.added'], dailyCap: 4 },
      'notification-policy',
    );
    const qualification = {
      group: 'qualification',
      scope: { type: 'qualification', sourceId: 'schedule-fixture', jobId: 'job-fixture', partition: 'partition-fixture', language: 'fr' },
      key: 'expectation',
    } as const;
    await exercise(qualification, {
      configurationStatus: 'configured', expectedSchedule: '30 17 * * SAT', timeZone: 'UTC',
      graceMinutes: 180, lateAfterMinutes: 180, gapAfterMinutes: 10260,
      owner: 'operator-fixture', evidence: 'local fixture', rationale: 'Explicit test-only expectation.',
      effectiveAt: '2026-12-16T00:00:00Z',
    }, {
      configurationStatus: 'configured', expectedSchedule: '30 17 * * SAT', timeZone: 'UTC',
      graceMinutes: 180, lateAfterMinutes: 180, gapAfterMinutes: 10260,
      owner: 'second-operator-fixture', evidence: 'local fixture', rationale: 'Explicit stale test expectation.',
      effectiveAt: '2026-12-16T00:00:00Z',
    }, 'qualification');

    // Platform and workspace brief defaults are distinct documents; a bad scope is rejected.
    const workspaceBrief = { group: 'brief-sharing', scope: { type: 'workspace', workspaceId: `brief-isolation-${crypto.randomUUID()}` }, key: 'defaults' } as const;
    await settings.applyDocument('workspace-admin', workspaceBrief, { lifetimeDays: 30 }, { expectedVersion: 1, reason: 'Workspace lifetime override' });
    expect(await settings.getDocument(workspaceBrief)).toMatchObject({ value: { lifetimeDays: 30 }, version: 2 });
    expect(await settings.getDocument({ group: 'brief-sharing', scope: { type: 'platform' }, key: 'defaults' }))
      .toMatchObject({ value: { lifetimeDays: 7 }, version: 3 });
    await expect(settings.getDocument({
      group: 'notifications', scope: { type: 'workspace', workspaceId: 'not-supported' }, key: 'policy',
    } as unknown as RuntimeSettingIdentity)).rejects.toMatchObject({ code: 'invalid' });
  });

  it('qualification scopes stay distinct and missing dimensions remain explicitly unmonitored', async () => {
    const english = {
      group: 'qualification',
      scope: { type: 'qualification', sourceId: 'gazette', jobId: 'gazette.refresh', partition: 'part-i', language: 'en' },
      key: 'expectation',
    } as const;
    const french = {
      group: 'qualification',
      scope: { type: 'qualification', sourceId: 'gazette', jobId: 'gazette.refresh', partition: 'part-i', language: 'fr' },
      key: 'expectation',
    } as const;
    const unknown = {
      group: 'qualification',
      scope: { type: 'qualification', sourceId: 'gazette', jobId: 'gazette.refresh', partition: null, language: null },
      key: 'expectation',
    } as const;
    expect((await settings.getDocument(english)).value).toEqual(UNCONFIGURED_QUALIFICATION_EXPECTATION);
    expect(await settings.getDocument(unknown)).toMatchObject({ value: { configurationStatus: 'not-monitored' }, persisted: false });

    const expectation: QualificationExpectation = {
      configurationStatus: 'configured', expectedSchedule: '0 15 * * SAT', timeZone: 'UTC',
      graceMinutes: 240, lateAfterMinutes: 240, gapAfterMinutes: 10200,
      owner: 'gazette', evidence: 'local job registry', rationale: 'Expectation only; does not configure a trigger.',
      effectiveAt: '2026-12-16T00:00:00Z',
    };
    await settings.applyDocument('monitoring-admin', english, expectation, { expectedVersion: 1, reason: 'Record source expectation' });
    expect((await settings.getDocument(english)).value).toMatchObject({ configurationStatus: 'configured' });
    expect(await settings.getDocument(french)).toMatchObject({ value: { configurationStatus: 'unconfigured' }, persisted: false });

    const stored = await database.prepare(`SELECT setting_group, scope_type, scope_id, document_key
      FROM runtime_setting WHERE setting_group = 'qualification'`).all();
    expect(stored.results).toHaveLength(1);
    expect(stored.results[0]).toMatchObject({ setting_group: 'qualification', scope_type: 'qualification', document_key: 'expectation' });
    // An expectation does not mutate source-lane enablement or scheduler controls.
    expect((await settings.getEffective()).sourceLanes.find(lane => lane.id === 'gazette.refresh')?.enabled).toBe(true);
  });

  it('secret-like fields are rejected and scoped audit rows remain append-only', async () => {
    const identity = { group: 'brief-sharing', scope: { type: 'platform' }, key: 'defaults' } as const;
    const before = await settings.listDocumentAudit(identity);
    await expect(settings.applyDocument('secret-admin', identity, {
      lifetimeDays: 30, apiToken: 'must-not-persist',
    } as never, { expectedVersion: 1, reason: 'Attempt prohibited field' })).rejects.toMatchObject({ code: 'invalid' });
    expect(await settings.listDocumentAudit(identity)).toHaveLength(before.length);
    expect(await settings.getDocument(identity)).toMatchObject({ persisted: false, value: { lifetimeDays: 7 } });

    await settings.applyDocument('share-admin', identity, { lifetimeDays: 30 }, { expectedVersion: 1, reason: 'Audit immutability test' });
    const audit = await settings.listDocumentAudit(identity);
    expect(audit).toHaveLength(before.length + 1);
    const auditEntry = audit.find(entry => entry.reason === 'Audit immutability test');
    expect(auditEntry).toMatchObject({ reason: 'Audit immutability test', actorUserId: 'share-admin' });
    await expect(database.prepare('UPDATE runtime_setting_audit SET reason = ? WHERE id = ?')
      .bind('tampered', auditEntry!.id).run()).rejects.toThrow(/append-only/i);
    await expect(database.prepare('DELETE FROM runtime_setting_audit WHERE id = ?')
      .bind(auditEntry!.id).run()).rejects.toThrow(/append-only/i);
  });

  it('notification policy cannot enable delivery/provider, even via direct D1 write', async () => {
    const identity = { group: 'notifications', scope: { type: 'platform' }, key: 'policy' } as const;
    await expect(settings.applyDocument('notification-admin', identity, {
      ...DEFAULT_NOTIFICATION_POLICY,
      deliveryEnabled: true,
    } as unknown as NotificationPolicy, { expectedVersion: 1, reason: 'Must remain disabled' }))
      .rejects.toMatchObject({ code: 'invalid' });
    expect(await settings.getDocument(identity)).toMatchObject({ persisted: false, value: { deliveryEnabled: false, providerEnabled: false } });

    await expect(database.prepare(`INSERT INTO runtime_setting
      (key, value_json, version, updated_by, updated_at, reason, setting_group, scope_type, scope_id, document_key)
      VALUES (?, ?, 2, ?, 1, ?, 'notifications', 'platform', 'platform', 'policy')`)
      .bind(`runtime:v1:notifications|platform|platform|policy`, JSON.stringify({
        ...DEFAULT_NOTIFICATION_POLICY, deliveryEnabled: true,
      }), 'direct-admin', 'direct-write test').run()).rejects.toThrow(/delivery and providers are disabled/i);
  });

  it('rejects generic secret authority and pipeline start/deploy controls; unsupported groups report unavailable', async () => {
    const unsupported = settings.unavailableGroup('credentials');
    expect(unsupported).toEqual({ state: 'unavailable', group: 'credentials', reason: 'outside-this-wave' });
    expect(settings.unavailableGroup('rbac').state).toBe('unavailable');

    await expect(settings.apply('pipeline-admin', {
      sourceLanes: [{ ...DEFAULT_RUNTIME_SETTINGS.sourceLanes[0]!, id: 'pipeline.start' }],
    } as never, { expectedVersion: 1, reason: 'A setting is not a pipeline command' })).rejects.toMatchObject({ code: 'invalid' });
    await expect(settings.applyDocument('pipeline-admin', {
      group: 'pipeline-control', scope: { type: 'platform' }, key: 'start',
    } as unknown as RuntimeSettingIdentity, {} as never, { expectedVersion: 1, reason: 'Unsupported control' }))
      .rejects.toMatchObject({ code: 'invalid' });
    const pipelineRows = await database.prepare("SELECT count(*) AS count FROM runtime_setting WHERE setting_group = 'pipeline-control'")
      .first<{ count: number }>();
    expect(pipelineRows?.count).toBe(0);
  });
});
