import { auth } from '@chester-hill-solutions/auth-d1';
import { drizzleAdapter } from '@chester-hill-solutions/auth-d1/drizzle-adapter';
import { authSchema } from '@chester-hill-solutions/auth-d1/schema';
import { testUtils } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/d1';
import { Miniflare } from 'miniflare';
import { RouterContextProvider } from 'react-router';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ControlActionData, ControlLoaderData } from '../services/home/app/admin-settings-controls.server';
import { appEnv, type AppEnv } from '../services/home/app/env.server';
import { resolveRuntimeGate } from '../services/home/app/gates.server';
// @ts-expect-error The tooling TypeScript config has no JSX; Vitest transforms the route, checked by typecheck:app.
import { action, loader } from '../services/home/app/routes/admin-settings';
import { createAdminRbacTemplates } from '../src/admin/rbac-templates.server';
import { DEFAULT_NOTIFICATION_POLICY, UNCONFIGURED_QUALIFICATION_EXPECTATION, type QualificationExpectation } from '../src/admin/settings';
import { createWorkspaceAccess } from '../src/web/workspace-access.server';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

const origin = 'https://civic.example';
const path = `${origin}/admin/settings`;
const domain = 'staff.example';
const platform = { control: 'platform-gate', scopeId: '' };
const workspace = { control: 'workspace-gate', scopeId: 'Alpha' };
const secondWorkspace = { control: 'workspace-gate', scopeId: 'Beta' };
const viewer = { control: 'template', scopeId: 'viewer' };
const notifications = { control: 'notifications', scopeId: '' };
function qualification(source: string | null, job: string | null, partition: string | null, language: 'en' | 'fr' | null) {
  return { control: 'qualification', scopeId: JSON.stringify([source, job, partition, language]) };
}
const exact = qualification('gazette-part-ii', 'gazette.refresh', 'test-partition', 'en');
const expectation: QualificationExpectation = {
  configurationStatus: 'configured', expectedSchedule: '15 9 * * SAT', timeZone: 'America/Toronto',
  graceMinutes: 30, lateAfterMinutes: 60, gapAfterMinutes: 120, owner: 'Local test operator',
  evidence: 'Narrative fixture only; no observed records.', rationale: 'Exercise configuration readback',
  effectiveAt: '2026-12-19T09:15:00-05:00',
};
type Scope = typeof workspace;

// Local Workerd D1 pays a cold start per file; individual cases stay well under this.
vi.setConfig({ testTimeout: 30_000 });

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('authenticated runtime gate and template settings route with local Workerd D1', () => {
  let worker: Miniflare;
  let database: D1Database;
  let env: AppEnv;
  let staff: Headers;
  let anotherStaff: Headers;
  let assignedStaff: Headers;
  let nonStaff: Headers;
  let unverified: Headers;
  let noGoogle: Headers;
  let revoked: Headers;
  let revocable: Headers;
  let revocableId: string;

  function context() {
    const context = new RouterContextProvider();
    context.set(appEnv, env);
    return context;
  }

  function target(scope: Scope) {
    return `${path}?${new URLSearchParams(scope)}`;
  }

  async function load(scope: Scope, headers = staff) {
    return loader({ request: new Request(target(scope), { headers }), context: context(), params: {} });
  }

  async function read(scope: Scope): Promise<Extract<ControlLoaderData, { state: 'ready' }>> {
    const response = await load(scope);
    expect(new Headers(response.init?.headers).get('Cache-Control')).toBe('private, no-store');
    const body = response.data;
    if (body.state !== 'ready' || body.control.state !== 'ready') throw new Error('Expected a loaded control');
    return body.control;
  }

  const reason = 'Local settings review';
  function fields(scope: Scope, operation: string, version: number, values: Record<string, string> = {}) {
    return { intent: 'runtime-control', operation, ...scope, expectedVersion: String(version), reason, ...values };
  }

  async function post(body: Record<string, string> | URLSearchParams, headers = staff, from: string | null = origin, url = path) {
    const requestHeaders = new Headers(headers);
    if (from !== null) requestHeaders.set('Origin', from);
    return action({ request: new Request(url, {
      method: 'POST', headers: requestHeaders, body: new URLSearchParams(body),
    }), context: context(), params: {} });
  }

  async function review(scope: Scope, value: object, version = 1, headers = staff) {
    const response = await post(fields(scope, 'preview', version, { candidate: JSON.stringify(value) }), headers);
    const body = response.data;
    if (body.state !== 'control-previewed') throw new Error(`Expected a preview: ${JSON.stringify(body)}`);
    return body;
  }

  function reviewed(preview: Extract<ControlActionData, { state: 'control-previewed' }>) {
    return fields({ control: preview.control, scopeId: preview.scopeId }, 'apply', preview.expectedVersion, {
      candidate: JSON.stringify(preview.candidate), receipt: preview.receipt, expiresAt: String(preview.expiresAt), reason: preview.reason,
    });
  }

  async function assertResponse(response: Awaited<ReturnType<typeof post>>, status: number, result: object) {
    expect(response.init?.status).toBe(status);
    expect(response.data).toMatchObject(result);
  }

  const gateActor = (workspaceId: string) => ({ workspaceId, role: 'owner', canWritePolicy: true, canManageMembers: true });

  beforeAll(async () => {
    const name = 'admin-settings-controls-workerd-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(database);
    env = {
      APP_AUTH_DB: database, APP_ORIGIN: origin, APP_STAFF_DOMAIN: domain,
      APP_AUTH_SECRET: 'Local-only-test-secret-for-authenticated-settings',
      APP_GOOGLE_CLIENT_ID: 'local-client', APP_GOOGLE_CLIENT_SECRET: 'local-secret',
      WORKSPACE_GATE_PLAN: 'metered', WORKSPACE_GATE_KILL: 'workspace.parlvu',
      WORKSPACE_GATE_ALLOW: JSON.stringify({ 'workspace.parlvu': ['Alpha'] }),
      WORKSPACE_GATE_OVERRIDES: JSON.stringify({ workspaces: { Alpha: {
        plan: 'enterprise', features: { 'workspace.parlvu': false },
      } } }),
    };
    const testAuth = auth({
      baseURL: origin, secret: env.APP_AUTH_SECRET,
      database: drizzleAdapter(drizzle(database, { schema: authSchema }), { provider: 'sqlite', schema: authSchema }),
      advanced: { cookiePrefix: 'civicsignal' }, plugins: [testUtils()],
    });
    const { test } = await testAuth.$context;
    async function signIn(email: string, emailVerified = true, google = true) {
      const user = await test.saveUser(test.createUser({ email, emailVerified }));
      if (google) {
        const now = Date.now();
        await database.prepare(`INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at)
          VALUES (?, ?, 'google', ?, ?, ?)`).bind(crypto.randomUUID(), email, user.id, now, now).run();
      }
      return test.login({ userId: user.id });
    }
    ({ headers: staff } = await signIn(`operator@${domain}`));
    ({ headers: anotherStaff } = await signIn(`second@${domain}`));
    const assigned = await signIn(`assigned@${domain}`);
    assignedStaff = assigned.headers;
    ({ headers: nonStaff } = await signIn('outsider@elsewhere.example'));
    ({ headers: unverified } = await signIn(`unverified@${domain}`, false));
    ({ headers: noGoogle } = await signIn(`password@${domain}`, true, false));
    const revokedLogin = await signIn(`revoked@${domain}`);
    revoked = revokedLogin.headers;
    await database.prepare('DELETE FROM session WHERE user_id = ?').bind(revokedLogin.user.id).run();
    const revocableLogin = await signIn(`revocable@${domain}`);
    revocable = revocableLogin.headers;
    revocableId = revocableLogin.user.id;
    await database.batch([
      database.prepare(`INSERT INTO workspace(id, name, slug) VALUES
        ('Alpha', 'Alpha workspace', 'alpha-slug'), ('Beta', 'Beta workspace', 'beta-slug')`),
      database.prepare(`INSERT INTO user(id, name, email, email_verified) VALUES
        ('viewer-a', 'Viewer A', 'viewer-a@elsewhere.example', 1), ('viewer-b', 'Viewer B', 'viewer-b@elsewhere.example', 1),
        ('custom', 'Custom role user', 'custom@elsewhere.example', 1)`),
      database.prepare(`INSERT INTO workspace_role(id, name, workspace_id, rank, version)
        VALUES ('local-custom', 'Local custom', 'Alpha', 0, 1)`),
      database.prepare(`INSERT INTO workspace_member(id, user_id, workspace_id, role_id) VALUES
        ('a-view', 'viewer-a', 'Alpha', 'viewer'), ('b-view', 'viewer-b', 'Beta', 'viewer'),
        ('a-custom', 'custom', 'Alpha', 'local-custom'), ('assigned-view', ?, 'Beta', 'viewer')`).bind(assigned.user.id),
      database.prepare(`INSERT INTO workspace_feature_permission(id, workspace_id, role_id, feature_id, allowed) VALUES
        ('explicit-deny', 'Beta', 'viewer', 'workspace.policy.write', 0),
        ('custom-deny', 'Alpha', 'local-custom', 'workspace.policy.write', 0)`),
    ]);
  }, 30_000);

  afterAll(async () => { await worker?.dispose(); }, 30_000);

  it('enforces the actual staff session and same-origin POST boundary on settings reads and mutations', async () => {
    for (const scope of [workspace, notifications, exact]) {
      for (const [headers, status] of [[new Headers(), 302], [revoked, 302], [nonStaff, 403], [unverified, 403], [noGoogle, 403]] as const) {
        await expect(load(scope, headers)).rejects.toMatchObject({ status });
        for (const operation of ['preview', 'apply', 'rollback']) {
          await expect(post(fields(scope, operation, 1), headers)).rejects.toMatchObject({ status });
        }
      }
      for (const from of [null, 'null', 'https://elsewhere.example']) {
        for (const operation of ['preview', 'apply', 'rollback']) {
          await assertResponse(await post(fields(scope, operation, 1), staff, from), 403, { state: 'error', code: 'forbidden' });
        }
      }
    }
    const request = fields(workspace, 'preview', 1, { candidate: '{}' });
    await expect(post(request, staff, origin, 'https://elsewhere.example/admin/settings')).rejects.toMatchObject({ status: 403 });
    await assertResponse(await post(request), 200, { state: 'control-previewed' });
    const preview = await review(workspace, {}, 1, revocable);
    const policyPreview = await review(notifications, { ...DEFAULT_NOTIFICATION_POLICY, dailyCap: 3 }, 1, revocable);
    const expectationPreview = await review(exact, expectation, 1, revocable);
    await database.prepare('DELETE FROM session WHERE user_id = ?').bind(revocableId).run();
    for (const draft of [preview, policyPreview, expectationPreview]) {
      await expect(post(reviewed(draft), revocable)).rejects.toMatchObject({ status: 302 });
      expect((await read({ control: draft.control, scopeId: draft.scopeId })).selected)
        .toMatchObject({ version: 1, persisted: false, audit: [] });
    }
  });

  it('reviews, saves and restores platform notification policy with delivery locked and no preferences', async () => {
    const policy = {
      ...DEFAULT_NOTIFICATION_POLICY, dailyCap: 3, allowedUrgentEventClasses: ['meeting.moved', 'deadline.shortened'],
      quietHours: { startLocalTime: '22:00', endLocalTime: '07:00', timeZone: 'America/Toronto' },
    };
    for (const changes of [
      { deliveryEnabled: true }, { providerEnabled: true }, { digestMode: 'send' }, { deadlineHorizonDays: 1 },
      { preferences: { timeZone: 'Europe/Paris' } }, { dailyCap: 0 }, { allowedUrgentEventClasses: ['deadline.changed'] },
      { quietHours: { ...policy.quietHours, startLocalTime: null } },
      { quietHours: { ...policy.quietHours, timeZone: 'Unknown/Zone' } },
    ]) {
      await assertResponse(await post(fields(notifications, 'preview', 1, { candidate: JSON.stringify({ ...policy, ...changes }) })),
        400, { state: 'control-error', code: 'invalid' });
    }
    const preview = await review(notifications, policy);
    expect(preview).toMatchObject({ current: DEFAULT_NOTIFICATION_POLICY, candidate: policy, example: null,
      diff: expect.arrayContaining([{ field: 'dailyCap', from: null, to: 3 }]) });
    expect((await read(notifications)).selected).toMatchObject({
      version: 1, persisted: false, audit: [], value: DEFAULT_NOTIFICATION_POLICY,
    });
    await assertResponse(await post(reviewed(preview), anotherStaff), 400, { state: 'control-error', code: 'invalid' });
    await assertResponse(await post({ ...reviewed(preview), candidate: JSON.stringify({ ...policy, dailyCap: 4 }) }),
      400, { state: 'control-error', code: 'invalid' });
    await assertResponse(await post(reviewed(preview)), 200, { state: 'control-success', version: 2, changed: true });
    await assertResponse(await post(reviewed(preview)), 409, { state: 'control-conflict' });
    const saved = await read(notifications);
    expect(saved.selected).toMatchObject({ version: 2, persisted: true, value: policy,
      audit: [{ action: 'setting.changed', actorUserId: expect.any(String), reason, before: DEFAULT_NOTIFICATION_POLICY, after: policy }],
    });
    await assertResponse(await post(fields(notifications, 'rollback', 2, { auditSelection: saved.restore[0].selection })),
      200, { state: 'control-success', version: 3, changed: true });
    expect((await read(notifications)).selected).toMatchObject({ version: 3, value: DEFAULT_NOTIFICATION_POLICY,
      audit: [{ action: 'setting.rolled-back', reason, before: policy, after: DEFAULT_NOTIFICATION_POLICY }, { action: 'setting.changed' }],
    });
  });

  it('uses exact qualification scopes and never inherits a sibling value, receipt or audit snapshot', async () => {
    const scopeFields = { control: 'qualification', sourceId: 'gazette-part-ii', jobId: 'gazette.refresh', partition: '', language: 'en' };
    const nullPartition = qualification('gazette-part-ii', 'gazette.refresh', null, 'en');
    const noLanguage = qualification('gazette-part-ii', 'gazette.refresh', null, null);
    const siblings = [
      qualification('other-source', 'gazette.refresh', 'test-partition', 'en'),
      qualification('gazette-part-ii', 'hansard.house', 'test-partition', 'en'),
      qualification('gazette-part-ii', 'gazette.refresh', 'other-test-partition', 'en'),
      qualification('gazette-part-ii', 'gazette.refresh', 'test-partition', 'fr'),
    ];
    const fromPicker = await loader({
      request: new Request(`${path}?${new URLSearchParams(scopeFields)}`, { headers: staff }), context: context(), params: {},
    });
    expect(fromPicker.data).toMatchObject({ control: { state: 'ready', selected: {
      ...nullPartition, qualificationScope: { partition: null, language: 'en' }, declaredCrons: expect.arrayContaining([expect.any(String)]),
      version: 1, persisted: false, value: { configurationStatus: 'not-monitored' },
    } } });
    for (const query of [
      { ...scopeFields, partition: undefined },
      { ...scopeFields, scopeId: nullPartition.scopeId },
      { ...scopeFields, language: 'de' },
    ]) {
      const search = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) if (value !== undefined) search.append(key, value);
      const response = await loader({
        request: new Request(`${path}?${search}`, { headers: staff }), context: context(), params: {},
      });
      expect(response.data).toMatchObject({ control: { state: 'error', code: 'invalid' } });
    }
    for (const scopeId of ['["gazette-part-ii", "gazette.refresh",null,"en"]', '["Gazette ","gazette.refresh",null,"en"]',
      '["gazette-part-ii","gazette.refresh","",null]', '["gazette-part-ii","gazette.refresh","en"]']) {
      const malformed = { ...exact, scopeId };
      expect((await load(malformed)).data).toMatchObject({ control: { state: 'error', code: 'invalid' } });
      await assertResponse(await post(fields(malformed, 'preview', 1, { candidate: JSON.stringify(expectation) })),
        400, { state: 'control-error', code: 'invalid' });
    }
    for (const patch of [
      { configurationStatus: 'not-monitored' }, { expectedSchedule: '99 9 * * SAT' }, { timeZone: null },
      { lateAfterMinutes: 1 }, { gapAfterMinutes: 60 }, { effectiveAt: '2026-12-19T09:15:00' }, { startEnabled: true },
    ]) {
      await assertResponse(await post(fields(exact, 'preview', 1, { candidate: JSON.stringify({ ...expectation, ...patch }) })),
        400, { state: 'control-error', code: 'invalid' });
    }
    const preview = await review(exact, expectation);
    expect(preview).toMatchObject({ current: UNCONFIGURED_QUALIFICATION_EXPECTATION, candidate: expectation, example: null,
      diff: expect.arrayContaining([{ field: 'configurationStatus', from: 'unconfigured', to: 'configured' }]) });
    expect((await read(exact)).selected).toMatchObject({ version: 1, persisted: false, audit: [] });
    for (const sibling of siblings) {
      await assertResponse(await post({ ...reviewed(preview), ...sibling }), 400, { state: 'control-error', code: 'invalid' });
    }
    const nullPreview = await review(nullPartition, expectation);
    await assertResponse(await post({ ...reviewed(nullPreview), ...noLanguage }), 400, { state: 'control-error', code: 'invalid' });
    await assertResponse(await post(reviewed(nullPreview)), 200, { state: 'control-success', version: 2, changed: true });
    await assertResponse(await post(reviewed(preview)), 200, { state: 'control-success', version: 2, changed: true });
    await assertResponse(await post(reviewed(preview)), 409, { state: 'control-conflict', ...exact });
    const saved = await read(exact);
    expect(saved.selected).toMatchObject({ version: 2, persisted: true, value: expectation,
      audit: [{ action: 'setting.changed', reason, before: UNCONFIGURED_QUALIFICATION_EXPECTATION, after: expectation }],
    });
    const selection = saved.restore[0].selection;
    for (const sibling of [nullPartition, ...siblings, noLanguage]) {
      const ready = await read(sibling);
      expect(ready.selected.audit.map(row => row.id)).not.toContain(saved.selected.audit[0].id);
      await assertResponse(await post(fields(sibling, 'rollback', ready.selected.version, { auditSelection: selection })),
        404, { state: 'control-error', code: 'not-found' });
    }
    await assertResponse(await post(fields(exact, 'rollback', 1, { auditSelection: selection })),
      409, { state: 'control-conflict', ...exact });
    await assertResponse(await post(fields(exact, 'rollback', 2, { auditSelection: selection })),
      200, { state: 'control-success', version: 3, changed: true });
    expect((await read(exact)).selected).toMatchObject({ version: 3, value: UNCONFIGURED_QUALIFICATION_EXPECTATION,
      audit: [{ action: 'setting.rolled-back', before: expectation, after: UNCONFIGURED_QUALIFICATION_EXPECTATION }, { action: 'setting.changed' }],
    });
    expect((await read(nullPartition)).selected).toMatchObject({ version: 2, value: expectation, audit: [{ action: 'setting.changed' }] });
    expect((await read(noLanguage)).selected).toMatchObject({ version: 1, persisted: false, audit: [], value: { configurationStatus: 'not-monitored' } });
    const notMonitored = { ...UNCONFIGURED_QUALIFICATION_EXPECTATION, configurationStatus: 'not-monitored' };
    await assertResponse(await post(reviewed(await review(exact, notMonitored, 3))), 200,
      { state: 'control-success', version: 4, changed: true });
    expect((await read(exact)).selected).toMatchObject({ version: 4, persisted: true, value: notMonitored });
  });

  it('rejects malformed scopes and uses exact real workspace IDs for scopes and allowlists', async () => {
    for (const scopeId of ['alpha', 'alpha-slug', ' Alpha ', '', 'unknown']) {
      const response = await load({ ...workspace, scopeId });
      expect(response.data).toMatchObject({ control: { state: 'error', requestedId: scopeId } });
      expect((await post(fields({ ...workspace, scopeId }, 'preview', 1, { candidate: '{}' }))).init?.status).toBeGreaterThanOrEqual(400);
    }
    expect((await load({ ...platform, scopeId: 'Alpha' })).data).toMatchObject({ control: { state: 'error', code: 'invalid' } });
    expect((await load({ ...viewer, scopeId: 'local-custom' })).data).toMatchObject({ control: { state: 'error', code: 'invalid' } });
    const duplicate = new URLSearchParams(fields(workspace, 'preview', 1, { candidate: '{}' }));
    duplicate.append('scopeId', secondWorkspace.scopeId);
    await assertResponse(await post(duplicate), 400, { state: 'control-error', code: 'invalid' });
    await assertResponse(await post(fields(workspace, 'preview', 1, { candidate: '{"killSwitch":["all"]}' })),
      400, { state: 'control-error', code: 'invalid' });
    const loaded = (await read(platform)).selected;
    for (const [id, status] of [['alpha', 404], [' Alpha ', 400], ['alpha-slug', 404]] as const) {
      const candidate = { ...loaded.value, allowlist: { 'workspace.parlvu': [id] } };
      await assertResponse(await post(fields(platform, 'preview', 1, { candidate: JSON.stringify(candidate) })),
        status, { state: 'control-error' });
    }
  });

  it('reviews the exact bootstrap policy, and runtime consumes the platform change without losing gate precedence', async () => {
    const { selected } = await read(platform);
    expect(selected).toMatchObject({ control: 'platform-gate', version: 1, persisted: false, value: {
      plan: 'metered', killSwitch: ['workspace.parlvu'], allowlist: { 'workspace.parlvu': ['Alpha'] },
    } });
    const { features: seeded } = await resolveRuntimeGate(database, env, gateActor('Alpha'));
    expect(seeded['workspace.parlvu']).toMatchObject({ allowed: false, source: 'kill-switch' });
    const preview = await review(platform, { ...selected.value, killSwitch: [] });
    expect(preview).toMatchObject({ example: null, diff: [{ field: 'killSwitch', from: ['workspace.parlvu'], to: [] }] });
    expect((await read(platform)).selected).toMatchObject({ version: 1, persisted: false, audit: [] });
    const applied = reviewed(preview);
    await assertResponse(await post({ ...applied, scopeId: 'Alpha' }), 400, { state: 'control-error' });
    await assertResponse(await post({ ...applied, candidate: JSON.stringify({ ...preview.candidate, plan: 'free' }) }),
      400, { state: 'control-error' });
    await assertResponse(await post({ ...applied, reason: 'Unreviewed reason' }), 400, { state: 'control-error' });
    await assertResponse(await post(applied, anotherStaff), 400, { state: 'control-error' });
    await assertResponse(await post(applied), 200, { state: 'control-success', version: 2, changed: true });
    await assertResponse(await post(applied), 409, { state: 'control-conflict' });
    const { features: live } = await resolveRuntimeGate(database, env, gateActor('Alpha'));
    expect(live['workspace.parlvu']).toMatchObject({ allowed: true, source: 'allowlist' });
    const saved = await read(platform);
    expect(saved.selected.audit[0]).toMatchObject({ version: 2, reason,
      before: { killSwitch: ['workspace.parlvu'] }, after: { killSwitch: [] } });
    await assertResponse(await post(fields(platform, 'rollback', 2, { auditSelection: saved.restore[0].selection })),
      200, { state: 'control-success', operation: 'rollback', version: 3 });
    expect((await resolveRuntimeGate(database, env, gateActor('Alpha'))).features['workspace.parlvu'])
      .toMatchObject({ allowed: false, source: 'kill-switch' });
  });

  it('binds workspace previews and audited rollback to one exact workspace and treats no-op as no write', async () => {
    const loaded = (await read(workspace)).selected;
    expect(loaded).toMatchObject({ scopeId: 'Alpha', workspaceName: 'Alpha workspace', persisted: false,
      version: 1, value: { plan: 'enterprise', features: { 'workspace.parlvu': false } },
    });
    const candidate = { plan: 'free', features: { 'workspace.file_feed': false, 'workspace.parlvu': false } };
    const preview = await review(workspace, candidate);
    expect(preview.example).toMatchObject({ plan: { from: 'enterprise', to: 'free' }, diff: expect.arrayContaining([
      { field: 'workspace.file_feed', from: { allowed: true, source: 'plan' }, to: { allowed: false, source: 'override', denial: 'feature_unavailable' } },
    ]) });
    expect((await read(workspace)).selected.audit).toEqual([]);
    await assertResponse(await post({ ...reviewed(preview), scopeId: 'Beta' }), 400, { state: 'control-error' });
    await assertResponse(await post(fields(workspace, 'apply', 1, { candidate: JSON.stringify(candidate) })), 400, { state: 'control-error' });
    await assertResponse(await post(reviewed(preview)), 200, { state: 'control-success', changed: true, version: 2 });
    const [alpha, beta] = await Promise.all([
      resolveRuntimeGate(database, env, gateActor('Alpha')), resolveRuntimeGate(database, env, gateActor('Beta')),
    ]);
    expect(alpha.features['workspace.file_feed']).toMatchObject({ allowed: false, source: 'override' });
    expect(beta.features['workspace.file_feed']).toMatchObject({ allowed: true, source: 'plan' });
    const noChange = await review(workspace, candidate, 2);
    expect(noChange.diff).toEqual([]);
    await assertResponse(await post(reviewed(noChange)), 200, { state: 'control-success', changed: false, version: 2 });
    const exact = await read(workspace);
    expect(exact.selected.audit).toHaveLength(1);
    expect(exact.restore).toEqual([{ version: 1, selection: `before:${exact.selected.audit[0].id}`, value: loaded.value }]);
    const restore = exact.restore[0].selection;
    const { selected: other } = await read(secondWorkspace);
    await assertResponse(await post(reviewed(await review(secondWorkspace, { disabled: true }, other.version))), 200, { changed: true });
    await assertResponse(await post(fields(secondWorkspace, 'rollback', 2, { auditSelection: restore })), 404, { state: 'control-error' });
    await assertResponse(await post(fields(workspace, 'rollback', 2, { auditSelection: `after:${exact.selected.audit[0].id}` })),
      404, { state: 'control-error' });
    await assertResponse(await post(fields(workspace, 'rollback', 1, { auditSelection: restore })), 409, { state: 'control-conflict' });
    await assertResponse(await post(fields(workspace, 'rollback', 2, { auditSelection: restore })),
      200, { state: 'control-success', operation: 'rollback', version: 3, changed: true });
    const restored = await read(workspace);
    expect(restored.selected).toMatchObject({ value: loaded.value, audit: [
      { version: 3, action: 'setting.rolled-back', before: candidate, after: loaded.value }, { version: 2, action: 'setting.changed' },
    ] });
    expect((await resolveRuntimeGate(database, env, gateActor('Alpha'))).features['workspace.file_feed']).toMatchObject({ allowed: true });
  });

  it('edits only the global built-in template, with live fallback, role safeguards and audited restore', async () => {
    const initial = await read(viewer);
    const candidate = { ...initial.selected.value, 'workspace.policy.write': true };
    const preview = await review(viewer, candidate);
    expect(preview).toMatchObject({ scopeId: 'viewer', example: null, diff: [{ field: 'workspace.policy.write', from: false, to: true }] });
    expect((await read(viewer)).selected.audit).toEqual([]);
    const ownerScope = { control: 'template', scopeId: 'owner' };
    const owner = await read(ownerScope);
    for (const capability of ['workspace.owner', 'workspace.read', 'workspace.members.manage', 'workspace.roles.manage']) {
      await assertResponse(await post(fields(ownerScope, 'preview', owner.selected.version, {
        candidate: JSON.stringify({ ...owner.selected.value, [capability]: false }),
      })), 403, { state: 'control-error', code: 'forbidden' });
    }
    expect((await read(ownerScope)).selected).toEqual(owner.selected);
    await assertResponse(await post({ ...reviewed(preview), scopeId: 'member' }), 400, { state: 'control-error' });
    await assertResponse(await post(reviewed(await review(viewer, candidate, 1, assignedStaff)), assignedStaff),
      403, { state: 'control-error', code: 'forbidden' });
    await assertResponse(await post(reviewed(preview)), 200, { state: 'control-success', version: 2, changed: true });
    const access = createWorkspaceAccess(database);
    const canWrite = (userId: string, workspaceId: string) => access.hasCapability({ userId, workspaceId }, 'workspace.policy.write');
    expect(await canWrite('viewer-a', 'Alpha')).toBe(true);
    expect(await canWrite('viewer-b', 'Beta')).toBe(false);
    expect(await canWrite('custom', 'Alpha')).toBe(false);
    expect(await database.prepare(`SELECT id, allowed FROM workspace_feature_permission WHERE id IN ('explicit-deny', 'custom-deny')
      ORDER BY id`).all()).toMatchObject({ results: [{ id: 'custom-deny', allowed: 0 }, { id: 'explicit-deny', allowed: 0 }] });
    const changed = await read(viewer);
    expect(changed.selected.audit).toMatchObject([{ action: 'template.changed', version: 2, reason }]);
    await assertResponse(await post(fields(viewer, 'rollback', 2, { auditSelection: changed.restore[0].selection })),
      200, { state: 'control-success', version: 3 });
    expect(await canWrite('viewer-a', 'Alpha')).toBe(false);
    expect(await createAdminRbacTemplates(database).listAudit('viewer')).toMatchObject([
      { action: 'template.rolled-back', version: 3, after: { capabilities: initial.selected.value } },
      { action: 'template.changed', version: 2 },
    ]);
  });
});
