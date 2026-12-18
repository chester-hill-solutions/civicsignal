import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FEATURE_GATE_SETTINGS, type WorkspaceFeatureGateOverrides } from '../src/admin/settings';
import { createRuntimeSettings } from '../src/admin/settings.server';
import { featureRegistry } from '../services/home/app/gates';
import { resolveRuntimeGate } from '../services/home/app/gates.server';
import { workspaceGazetteRequest } from '../services/home/app/workspace-gazette.server';
import { testD1 } from './helpers/d1';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

const auth = testD1({ schema: '' });
beforeAll(() => applyHomeAuthMigrations(auth.db));
beforeEach(async () => { await auth.db.prepare('DELETE FROM runtime_setting').run(); });
afterAll(auth.close);

const owner = (workspaceId = 'workspace-alpha') => ({ workspaceId, role: 'owner' as const,
  canWritePolicy: true, canManageMembers: true });
const viewer = (workspaceId = 'workspace-alpha') => ({ workspaceId, role: 'viewer' as const,
  canWritePolicy: false, canManageMembers: false });
const platformIdentity = { group: 'feature-gates', scope: { type: 'platform' }, key: 'policy' } as const;
const workspaceIdentity = (workspaceId: string) => ({
  group: 'feature-gates', scope: { type: 'workspace', workspaceId }, key: 'overrides',
} as const);

function envFor(fetch: (input: RequestInfo | URL) => Promise<Response>) {
  return { APP_AUTH_DB: auth.db, CIVICSIGNAL_API: { fetch },
    WORKSPACE_API_CREDENTIALS: JSON.stringify({ 'workspace-alpha': { id: 'workspace-alpha', key: 'server-key-alpha' } }) };
}

function writePlatform(value: typeof DEFAULT_FEATURE_GATE_SETTINGS, expectedVersion = 1) {
  return createRuntimeSettings(auth.db).applyDocument('test-admin', platformIdentity, value, {
    expectedVersion, reason: 'focused Gazette runtime gate test',
  });
}

function writeWorkspace(workspaceId: string, value: WorkspaceFeatureGateOverrides, expectedVersion = 1) {
  return createRuntimeSettings(auth.db).applyDocument('test-admin', workspaceIdentity(workspaceId), value, {
    expectedVersion, reason: 'focused Gazette runtime gate test',
  });
}

describe('Gazette watch runtime gate and permission boundary', () => {
  it('defaults disabled for every plan and ignores the legacy environment flag', async () => {
    expect(featureRegistry['workspace.gazette_watch']).toMatchObject({
      access: 'write', plans: { free: false, metered: false, enterprise: false },
    });
    expect(DEFAULT_FEATURE_GATE_SETTINGS.planEntitlements['workspace.gazette_watch'])
      .toEqual({ free: false, metered: false, enterprise: false });
    const decision = await resolveRuntimeGate(auth.db, {}, owner());
    expect(decision.features['workspace.gazette_watch']).toMatchObject({ allowed: false });

    const fetch = vi.fn(async () => Response.json({}));
    const env = { APP_AUTH_DB: auth.db, CIVICSIGNAL_API: { fetch },
      WORKSPACE_STATUTE_LOOKUP_ID: 'workspace-alpha', WORKSPACE_STATUTE_LOOKUP_KEY: 'legacy-key',
      WORKSPACE_GAZETTE_WATCH: 'on' };
    expect(await workspaceGazetteRequest(env, owner())).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('enables one workspace through a runtime override and disables it again without touching another tenant', async () => {
    const seen: string[] = [];
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      seen.push(new Request(input).url);
      return Response.json({});
    });
    const env = envFor(fetch);
    await writeWorkspace('workspace-alpha', { features: { 'workspace.gazette_watch': true } });

    const request = await workspaceGazetteRequest(env, owner());
    expect(request).toBeTruthy();
    expect(await workspaceGazetteRequest(env, owner('workspace-beta'))).toBeNull();
    expect(fetch).not.toHaveBeenCalled();

    const response = await request!('/api/gazette/changes', { language: 'fr', topic: 'dindon', limit: 20 });
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(new URL(seen[0]!).pathname).toBe('/api/gazette/changes');

    await writeWorkspace('workspace-alpha', { features: { 'workspace.gazette_watch': false } }, 2);
    expect(await workspaceGazetteRequest(env, owner())).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('enables only allowlisted workspaces through the platform gate document', async () => {
    await writePlatform({ ...DEFAULT_FEATURE_GATE_SETTINGS,
      allowlist: { 'workspace.gazette_watch': ['workspace-alpha'] } });
    const fetch = vi.fn(async () => Response.json({}));
    const env = envFor(fetch);
    expect(await workspaceGazetteRequest(env, owner('workspace-alpha'))).toBeTruthy();
    expect(await workspaceGazetteRequest(env, owner('workspace-beta'))).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('denies viewers and kill-switched workspaces before credential resolution or fetch', async () => {
    await writeWorkspace('workspace-alpha', { features: { 'workspace.gazette_watch': true } });
    const fetch = vi.fn(async () => Response.json({}));
    const env = envFor(fetch);

    const viewerDecision = await resolveRuntimeGate(auth.db, env, viewer());
    expect(viewerDecision.features['workspace.gazette_watch']).toMatchObject({
      allowed: false, denial: 'feature_unavailable', source: 'workspace',
    });
    expect(await workspaceGazetteRequest(env, viewer())).toBeNull();
    expect(fetch).not.toHaveBeenCalled();

    await writePlatform({ ...DEFAULT_FEATURE_GATE_SETTINGS, killSwitch: ['workspace.gazette_watch'] });
    const killedDecision = await resolveRuntimeGate(auth.db, env, owner());
    expect(killedDecision.features['workspace.gazette_watch']).toMatchObject({
      allowed: false, denial: 'feature_unavailable', source: 'kill-switch',
    });
    expect(await workspaceGazetteRequest(env, owner())).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fails closed without credentials or the API feature entitlement and refuses stale requests before fetch', async () => {
    await writeWorkspace('workspace-alpha', {
      features: { 'workspace.gazette_watch': true, 'workspace.file_feed': false },
    });
    const fetch = vi.fn(async () => Response.json({}));
    const env = envFor(fetch);
    const gate = await resolveRuntimeGate(auth.db, env, owner());
    expect(gate.features['workspace.file_feed']).toMatchObject({ allowed: false, source: 'override' });
    expect(await workspaceGazetteRequest(env, owner())).toBeNull();
    expect(fetch).not.toHaveBeenCalled();

    await writeWorkspace('workspace-alpha', {
      features: { 'workspace.gazette_watch': true, 'workspace.file_feed': true },
    }, 2);
    const noCredential = { APP_AUTH_DB: auth.db, CIVICSIGNAL_API: { fetch } };
    expect(await workspaceGazetteRequest(noCredential, owner())).toBeNull();
    const malformedCredential = { ...noCredential, WORKSPACE_API_CREDENTIALS: '{' };
    expect(await workspaceGazetteRequest(malformedCredential, owner())).toBeNull();
    expect(fetch).not.toHaveBeenCalled();

    const request = await workspaceGazetteRequest(env, owner());
    expect(request).toBeTruthy();
    await writeWorkspace('workspace-alpha', {
      features: { 'workspace.gazette_watch': true, 'workspace.file_feed': false },
    }, 3);
    await expect(request!('/api/gazette/changes', { language: 'en', topic: 'turkey', limit: 20 }))
      .resolves.toMatchObject({ status: 403 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fails closed when persisted runtime settings are malformed', async () => {
    await auth.db.prepare(`INSERT INTO runtime_setting
      (key, value_json, version, updated_by, updated_at, reason, setting_group, scope_type, scope_id, document_key)
      VALUES (?, ?, 2, 'test', 1, 'malformed persisted document', 'feature-gates', 'platform', 'platform', 'policy')`)
      .bind('runtime:v1:feature-gates|platform|platform|policy', JSON.stringify({ plan: 'enterprise' })).run();
    const fetch = vi.fn(async () => Response.json({}));
    expect(await workspaceGazetteRequest(envFor(fetch), owner())).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
