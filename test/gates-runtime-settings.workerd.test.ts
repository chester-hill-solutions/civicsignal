import { Miniflare } from 'miniflare';
import { RouterContextProvider } from 'react-router';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FEATURE_GATE_SETTINGS, type FeatureGatePlatformSettings, type WorkspaceFeatureGateOverrides } from '../src/admin/settings';
import { createRuntimeSettings, RuntimeSettingsError } from '../src/admin/settings.server';
import { appEnv, type AppEnv } from '../services/home/app/env.server';
import { resolveRuntimeGate, resolveRuntimeFeatures } from '../services/home/app/gates.server';
import { workspaceApiRequest } from '../services/home/app/workspace-api.server';
import { featureState, workspaceGateContext, workspaceScopeMiddleware, workspaceSessionContext } from '../services/home/app/middleware.server';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('runtime feature gates in local Workerd D1', () => {
  let worker: Miniflare;
  let database: D1Database;
  let settings: ReturnType<typeof createRuntimeSettings>;

  const platformIdentity = { group: 'feature-gates', scope: { type: 'platform' }, key: 'policy' } as const;
  const workspaceIdentity = (workspaceId: string) => ({
    group: 'feature-gates', scope: { type: 'workspace', workspaceId }, key: 'overrides',
  } as const);
  const owner = (workspaceId: string) => ({ workspaceId, role: 'owner' as const,
    canWritePolicy: true, canManageMembers: true });
  const writePlatform = (value: FeatureGatePlatformSettings, expectedVersion = 1) => settings.applyDocument(
    'local-gate-test', platformIdentity, value, { expectedVersion, reason: 'exercise runtime gate policy' });
  const writeWorkspace = (workspaceId: string, value: WorkspaceFeatureGateOverrides, expectedVersion = 1) => settings.applyDocument(
    'local-gate-test', workspaceIdentity(workspaceId), value, { expectedVersion, reason: 'exercise workspace gate override' });

  beforeAll(async () => {
    const name = 'runtime-feature-gates-test';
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

  beforeEach(async () => { await database.prepare('DELETE FROM runtime_setting').run(); });
  afterAll(async () => { await worker?.dispose(); });

  it('uses environment values only as seeds, then persisted plan, kill, allowlist and overrides take precedence in order', async () => {
    const actor = owner('alpha');
    const seedEnv = {
      WORKSPACE_GATE_PLAN: 'metered',
      WORKSPACE_GATE_KILL: 'workspace.brief_ai',
      WORKSPACE_GATE_ALLOW: JSON.stringify({ 'workspace.brief_ai': ['someone-else'] }),
      WORKSPACE_GATE_OVERRIDES: JSON.stringify({ workspaces: { alpha: {
        plan: 'enterprise', features: { 'workspace.brief_ai': false },
      } } }),
    };
    const seeded = await resolveRuntimeGate(database, seedEnv, actor);
    expect(seeded.plan).toBe('enterprise');
    expect(seeded.features['workspace.brief_ai']).toMatchObject({ allowed: false, source: 'kill-switch' });

    const platformValue: FeatureGatePlatformSettings = { ...DEFAULT_FEATURE_GATE_SETTINGS, plan: 'free',
      killSwitch: ['workspace.brief_ai'],
      allowlist: { 'workspace.brief_ai': ['alpha'] },
      overrides: { 'workspace.brief_ai': false },
    };
    await writePlatform(platformValue);
    await writeWorkspace('alpha', { plan: 'enterprise', features: { 'workspace.brief_ai': true } });
    const persistedKill = await resolveRuntimeGate(database, { ...seedEnv, WORKSPACE_GATE_KILL: '' }, actor);
    expect(persistedKill.plan).toBe('enterprise');
    expect(persistedKill.features['workspace.brief_ai']).toMatchObject({ allowed: false, source: 'kill-switch' });

    await writePlatform({ ...platformValue, killSwitch: [] }, 2);
    const allowlisted = await resolveRuntimeGate(database, seedEnv, actor);
    expect(allowlisted.features['workspace.brief_ai']).toMatchObject({ allowed: true, source: 'allowlist' });

    await writePlatform({ ...platformValue, killSwitch: [], allowlist: {} }, 3);
    const workspaceOverrideWins = await resolveRuntimeGate(database, seedEnv, actor);
    expect(workspaceOverrideWins.features['workspace.brief_ai']).toMatchObject({ allowed: true, source: 'override' });
  });

  it('isolates workspace documents and honors typed plan entitlements', async () => {
    const persisted = { ...DEFAULT_FEATURE_GATE_SETTINGS, plan: 'free' as const,
      planEntitlements: { ...DEFAULT_FEATURE_GATE_SETTINGS.planEntitlements,
        'workspace.parlvu': { free: true, metered: true, enterprise: true } },
    };
    await writePlatform(persisted);
    await writeWorkspace('first', { features: { 'workspace.file_feed': false } });
    const env = { WORKSPACE_GATE_PLAN: 'enterprise', WORKSPACE_GATE_OVERRIDES: JSON.stringify({
      workspaces: { first: { features: { 'workspace.file_feed': true } }, second: { features: { 'workspace.file_feed': true } } },
    }) };

    const first = await resolveRuntimeFeatures(database, env, owner('first'));
    const second = await resolveRuntimeFeatures(database, env, owner('second'));
    expect(first['workspace.file_feed']).toMatchObject({ allowed: false, source: 'override' });
    expect(second['workspace.file_feed']).toMatchObject({ allowed: true, source: 'override' });
    expect(first['workspace.parlvu']).toMatchObject({ allowed: true, source: 'plan' });
  });

  it('checks current role capabilities after feature entitlement', async () => {
    await writePlatform({ ...DEFAULT_FEATURE_GATE_SETTINGS, plan: 'enterprise' });
    const viewer = { workspaceId: 'roles', role: 'viewer' as const, canWritePolicy: false, canManageMembers: false };
    const member = { workspaceId: 'roles', role: 'member' as const, canWritePolicy: true, canManageMembers: false };
    const viewerFeatures = await resolveRuntimeFeatures(database, {}, viewer);
    const memberFeatures = await resolveRuntimeFeatures(database, {}, member);
    expect(viewerFeatures['workspace.brief']).toMatchObject({ allowed: false, denial: 'feature_unavailable', source: 'workspace' });
    expect(memberFeatures['workspace.brief']).toMatchObject({ allowed: true, source: 'plan' });
    expect(viewerFeatures['workspace.members']).toMatchObject({ allowed: false, source: 'workspace' });
  });

  it('uses persisted documents at the workspace middleware boundary with the current membership actor', async () => {
    await writePlatform({ ...DEFAULT_FEATURE_GATE_SETTINGS, plan: 'free' });
    await writeWorkspace('middleware-ws', { plan: 'enterprise', features: { 'workspace.file_feed': false } });
    const context = new RouterContextProvider();
    context.set(workspaceSessionContext, {
      userId: 'member', headers: new Headers(), database,
      access: { requireWorkspace: vi.fn(async () => ({ id: 'middleware-ws', name: 'Middleware', role: 'viewer',
        canWritePolicy: false, canManageMembers: false })) } as never,
    });
    context.set(appEnv, { APP_AUTH_DB: database, WORKSPACE_GATE_PLAN: 'enterprise' } as AppEnv);

    await workspaceScopeMiddleware({ context, request: new Request('http://localhost/workspaces/middleware-ws'),
      params: { workspaceId: 'middleware-ws' } } as never);
    expect(context.get(workspaceGateContext)).toMatchObject({ plan: 'enterprise', role: 'viewer' });
    expect(featureState(context, 'workspace.file_feed')).toMatchObject({ allowed: false, source: 'override' });
  });

  it('fails closed on malformed persisted settings and never calls the upstream API', async () => {
    await database.prepare(`INSERT INTO runtime_setting
      (key, value_json, version, updated_by, updated_at, reason, setting_group, scope_type, scope_id, document_key)
      VALUES (?, ?, 2, 'test', 1, 'bad persisted document', 'feature-gates', 'platform', 'platform', 'policy')`)
      .bind('runtime:v1:feature-gates|platform|platform|policy', JSON.stringify({ plan: 'enterprise' })).run();
    const env = { APP_AUTH_DB: database, WORKSPACE_GATE_PLAN: 'enterprise', CIVICSIGNAL_API: { fetch: vi.fn(async () => Response.json({})) },
      WORKSPACE_API_CREDENTIALS: JSON.stringify({ alpha: { id: 'alpha', key: 'server-key' } }) };
    await expect(resolveRuntimeGate(database, env, owner('alpha'))).rejects.toMatchObject({
      name: 'RuntimeSettingsError', code: 'unavailable',
    } satisfies Partial<RuntimeSettingsError>);

    const request = workspaceApiRequest(env, 'alpha');
    expect(request).toBeTruthy();
    await expect(request!('/api/workspace/feed')).resolves.toMatchObject({ status: 503 });
    expect(env.CIVICSIGNAL_API.fetch).not.toHaveBeenCalled();

    await expect(resolveRuntimeGate({ prepare() { throw new Error('D1 unavailable'); } } as unknown as D1Database,
      {}, owner('alpha'))).rejects.toMatchObject({ code: 'unavailable' });
  });
});
