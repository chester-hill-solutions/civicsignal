import { RouterContextProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceAccessError } from '../src/web/workspace-access.server';
import { featureKeys, featureRegistry, evaluateFeature, type GateConfig } from '../services/home/app/gates';
import { gateConfig, resolveFeatures } from '../services/home/app/gates.server';
import { appEnv, type AppEnv } from '../services/home/app/env.server';
import { featureDenial, featureMiddleware, featureState, requireFeature, requireWorkspaceRole, workspaceGate, workspaceGateContext,
  workspaceScopeMiddleware, workspaceSessionContext, type WorkspaceGate, type WorkspaceSession } from '../services/home/app/middleware.server';


const config: GateConfig = { plan: 'free', disabled: false, quotaExhausted: false, killSwitch: new Set(), allowlist: {}, overrides: {} };
const actor = { workspaceId: 'ws', role: 'owner' as const, canWritePolicy: true, canManageMembers: true };

function gate(overrides: Partial<WorkspaceGate> = {}): WorkspaceGate {
  const features = Object.fromEntries(featureKeys.map(key => [key, evaluateFeature(key, config, actor)])) as WorkspaceGate['features'];
  return { workspaceId: 'ws', workspaceName: 'Workspace', userId: 'user', role: 'owner', canWritePolicy: true,
    canManageMembers: true, plan: 'free', headers: new Headers(), database: {} as D1Database,
    access: {} as WorkspaceGate['access'], features, ...overrides };
}

function request(method = 'GET') {
  return new Request('http://localhost/workspaces/ws/files', { method });
}

describe('commercial gate registry', () => {
  it('gives every feature a plan mapping and an access level', () => {
    expect(Object.keys(featureRegistry).sort()).toEqual([...featureKeys].sort());
    for (const key of featureKeys) {
      expect(featureRegistry[key].plans).toEqual({ free: expect.any(Boolean), metered: expect.any(Boolean), enterprise: expect.any(Boolean) });
      expect(['read', 'write', 'manage']).toContain(featureRegistry[key].access);
    }
  });

  it('parses plan, kill switch, allowlist and per-workspace overrides from env', () => {
    const parsed = gateConfig({
      WORKSPACE_GATE_PLAN: 'metered',
      WORKSPACE_GATE_KILL: 'workspace.brief_ai',
      WORKSPACE_GATE_ALLOW: JSON.stringify({ 'workspace.brief_ai': ['other'] }),
      WORKSPACE_GATE_OVERRIDES: JSON.stringify({ workspaces: { ws: { plan: 'enterprise', features: { 'workspace.brief_ai': false } } } }),
    }, 'ws');
    expect(parsed).toMatchObject({ plan: 'enterprise', killSwitch: new Set(['workspace.brief_ai']), overrides: { 'workspace.brief_ai': false } });
    expect(parsed.allowlist['workspace.brief_ai']).toEqual(['other']);
  });

  it('drops write and manage features for a viewer even when the plan allows them', () => {
    const viewer = { ...actor, role: 'viewer' as const, canWritePolicy: false, canManageMembers: false };
    const features = resolveFeatures({}, viewer);
    expect(features['workspace.policy_files']).toMatchObject({ allowed: true });
    expect(features['workspace.brief']).toMatchObject({ allowed: false, denial: 'feature_unavailable' });
    expect(features['workspace.members']).toMatchObject({ allowed: false });
  });

  it('evaluates kill switch, workspace state, allowlist, override, then plan', () => {
    const paid = featureKeys.find(key => featureRegistry[key].plans.free === false && featureRegistry[key].plans.metered === true);
    if (!paid) throw new Error('expected a paid feature');
    const paidConfig = { ...config, plan: 'free' as const };
    expect(evaluateFeature(paid, paidConfig, actor)).toMatchObject({ allowed: false, denial: 'plan_upgrade_required', source: 'plan' });
    expect(evaluateFeature(paid, { ...paidConfig, killSwitch: new Set(['all']) }, actor)).toMatchObject({ denial: 'feature_unavailable', source: 'kill-switch' });
    expect(evaluateFeature(paid, { ...paidConfig, disabled: true }, actor)).toMatchObject({ denial: 'workspace_disabled' });
    expect(evaluateFeature(paid, { ...paidConfig, quotaExhausted: true }, actor)).toMatchObject({ denial: 'quota_exhausted' });
    expect(evaluateFeature(paid, { ...paidConfig, allowlist: { [paid]: ['ws'] } }, actor)).toMatchObject({ allowed: true, source: 'allowlist' });
    expect(evaluateFeature(paid, { ...paidConfig, overrides: { [paid]: true } }, actor)).toMatchObject({ allowed: true, source: 'override' });
    expect(evaluateFeature(paid, { ...paidConfig, overrides: { [paid]: false } }, actor)).toMatchObject({ allowed: false, source: 'override' });
    expect(evaluateFeature(paid, { ...paidConfig, plan: 'metered' }, actor)).toMatchObject({ allowed: true, source: 'plan' });
  });
});

describe('gate context helpers', () => {
  it('returns the resolved feature state and throws a typed denial for mutations', () => {
    const context = new RouterContextProvider();
    context.set(workspaceGateContext, gate());
    expect(featureState(context, 'workspace.policy_files')).toMatchObject({ allowed: true });
    expect(() => requireFeature(context, 'workspace.policy_files')).not.toThrow();

    const denied = gate({ features: { ...gate().features, 'workspace.brief': { allowed: false, denial: 'plan_upgrade_required', source: 'plan' } } });
    context.set(workspaceGateContext, denied);
    try { requireFeature(context, 'workspace.brief'); throw new Error('expected denial'); }
    catch (error) { expect(error).toBeInstanceOf(Response); expect((error as Response).status).toBe(402); }
  });

  it('returns a typed denial for loaders and null when allowed', () => {
    const context = new RouterContextProvider();
    context.set(workspaceGateContext, gate());
    expect(featureDenial(context, 'workspace.core')).toBeNull();
    context.set(workspaceGateContext, gate({ features: { ...gate().features,
      'workspace.core': { allowed: false, denial: 'workspace_disabled', source: 'workspace' } } }));
    expect(featureDenial(context, 'workspace.core')).toMatchObject({ allowed: false, denial: 'workspace_disabled' });
  });

  it('enforces write and manage roles', () => {
    const context = new RouterContextProvider();
    context.set(workspaceGateContext, gate({ canWritePolicy: false, canManageMembers: false }));
    expect(() => requireWorkspaceRole(context, 'write')).toThrow();
    expect(() => requireWorkspaceRole(context, 'manage')).toThrow();
    context.set(workspaceGateContext, gate({ canWritePolicy: true, canManageMembers: true }));
    expect(() => requireWorkspaceRole(context, 'write')).not.toThrow();
  });

  it('workspaceGate throws when the parent middleware did not run', () => {
    expect(() => workspaceGate(new RouterContextProvider())).toThrow();
  });
});

describe('feature middleware', () => {
  it('passes allowed requests and soft-allows denied GETs for the loader to render', async () => {
    const context = new RouterContextProvider();
    context.set(workspaceGateContext, gate());
    const next = vi.fn(async () => new Response(null));
    await expect(featureMiddleware('workspace.policy_files')({ context, request: request(), params: {} } as never, next)).resolves.toBeInstanceOf(Response);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('blocks every Phase 0 mutation key when denied and allows the staff workspace', async () => {
    const keys = ['workspace.setup', 'workspace.drafts', 'workspace.provision_watch',
      'workspace.brief', 'workspace.members'] as const;
    const context = new RouterContextProvider();
    const allowed = gate();
    context.set(workspaceGateContext, allowed);
    for (const key of keys) expect(() => requireFeature(context, key)).not.toThrow();
    expect(featureState(context, 'workspace.gazette_watch')).toMatchObject({ allowed: false });
    const denied = gate({ features: Object.fromEntries(keys.map(key => [key,
      { allowed: false, denial: 'feature_unavailable', source: 'kill-switch' }])) as never });
    context.set(workspaceGateContext, denied);
    const next = vi.fn(async () => undefined);
    for (const key of keys) {
      expect(() => requireFeature(context, key)).toThrow();
      await expect(featureMiddleware(key)({ context, request: request('POST'), params: {} } as never, next))
        .rejects.toMatchObject({ status: 403 });
    }
  });

  it('hard-blocks a denied mutation and lets a denied GET reach the loader', async () => {
    const context = new RouterContextProvider();
    const denied = gate({ features: { ...gate().features, 'workspace.brief': { allowed: false, denial: 'feature_unavailable', source: 'kill-switch' } } });
    context.set(workspaceGateContext, denied);
    const next = vi.fn(async () => undefined);
    await expect(featureMiddleware('workspace.brief')({ context, request: request('POST'), params: {} } as never, next)).rejects.toMatchObject({ status: 403 });
    expect(next).not.toHaveBeenCalled();
    await featureMiddleware('workspace.brief')({ context, request: request(), params: {} } as never, next);
    expect(next).toHaveBeenCalledTimes(1);
  });
});

describe('workspace scope middleware', () => {
  it('redirects an unauthenticated request', async () => {
    const context = new RouterContextProvider();
    try { await workspaceScopeMiddleware({ context, request: request(), params: { workspaceId: 'ws' } } as never); throw new Error('expected redirect'); }
    catch (error) { expect(error).toBeInstanceOf(Response); expect((error as Response).status).toBe(302); }
  });

  it('returns 404 for a non-member and 403 for a denied role without leaking the workspace', async () => {
    for (const [code, status] of [['not-found', 404], ['forbidden', 403]] as const) {
      const context = new RouterContextProvider();
      const session: WorkspaceSession = { userId: 'user', headers: new Headers(), database: {} as D1Database,
        access: { requireWorkspace: async () => { throw new WorkspaceAccessError(code); } } as never };
      context.set(workspaceSessionContext, session);
      context.set(appEnv, {} as AppEnv);
      await expect(workspaceScopeMiddleware({ context, request: request(), params: { workspaceId: 'ws' } } as never))
        .rejects.toMatchObject({ status });
    }
  });

  it('fails closed when the runtime settings database is unavailable', async () => {
    const context = new RouterContextProvider();
    const session: WorkspaceSession = { userId: 'user', headers: new Headers(), database: {} as D1Database,
      access: { requireWorkspace: async () => ({ id: 'ws', name: 'Workspace', role: 'owner', canManageMembers: true, canWritePolicy: true }) } as never };
    context.set(workspaceSessionContext, session);
    context.set(appEnv, {} as AppEnv);
    await expect(workspaceScopeMiddleware({ context, request: request(), params: { workspaceId: 'ws' } } as never))
      .rejects.toMatchObject({ status: 503 });
    expect(context.get(workspaceGateContext)).toBeNull();
  });
});
