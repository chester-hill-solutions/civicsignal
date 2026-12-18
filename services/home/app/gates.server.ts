import { DEFAULT_FEATURE_GATE_SETTINGS, type FeatureGatePlatformSettings, type WorkspaceFeatureGateOverrides } from '../../../src/admin/settings';
import { createRuntimeSettings, RuntimeSettingsError } from '../../../src/admin/settings.server';
import { evaluateFeature, featureKeys, featureRegistry, isFeatureKey, roleAllows, type FeatureDecision, type FeatureKey, type GateActor,
  type GateConfig, type Plan } from './gates';

type GateEnv = {
  APP_AUTH_DB?: D1Database;
  WORKSPACE_GATE_PLAN?: string;
  WORKSPACE_GATE_KILL?: string;
  WORKSPACE_GATE_ALLOW?: string;
  WORKSPACE_GATE_OVERRIDES?: string;
};

type WorkspaceOverride = {
  plan?: Plan;
  disabled?: boolean;
  quotaExhausted?: boolean;
  features?: Record<string, boolean>;
};

function parseJson(value: string | undefined): unknown {
  if (!value) return null;
  try { return JSON.parse(value); } catch { return null; }
}

function isPlan(value: string | undefined): value is Plan {
  return value === 'free' || value === 'metered' || value === 'enterprise';
}

function killSwitch(value: string | undefined): FeatureGatePlatformSettings['killSwitch'] {
  return (value ?? '').split(',').map(item => item.trim()).filter((entry): entry is FeatureKey | 'all' =>
    entry === 'all' || isFeatureKey(entry));
}

function allowlist(value: string | undefined): FeatureGatePlatformSettings['allowlist'] {
  const parsed = parseJson(value);
  const result: FeatureGatePlatformSettings['allowlist'] = {};
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return result;
  for (const [key, ids] of Object.entries(parsed as Record<string, unknown>)) {
    if (!isFeatureKey(key) || !Array.isArray(ids)) continue;
    const workspaces = ids.filter((id): id is string => typeof id === 'string'
      && id.trim().length > 0 && id.trim().length <= 200).map(id => id.trim());
    if (workspaces.length) result[key] = workspaces;
  }
  return result;
}

function workspaceOverride(value: string | undefined, workspaceId: string): WorkspaceOverride {
  const parsed = parseJson(value);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const workspaces = (parsed as { workspaces?: unknown }).workspaces;
  if (!workspaces || typeof workspaces !== 'object' || Array.isArray(workspaces)) return {};
  const entry = (workspaces as Record<string, unknown>)[workspaceId];
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return {};
  const candidate = entry as WorkspaceOverride;
  const features: Record<string, boolean> = {};
  if (candidate.features && typeof candidate.features === 'object' && !Array.isArray(candidate.features)) {
    for (const [key, allowed] of Object.entries(candidate.features)) {
      if (isFeatureKey(key) && typeof allowed === 'boolean') features[key] = allowed;
    }
  }
  return {
    plan: typeof candidate.plan === 'string' && isPlan(candidate.plan) ? candidate.plan : undefined,
    disabled: candidate.disabled === true,
    quotaExhausted: candidate.quotaExhausted === true,
    features,
  };
}

/** Env values are legacy bootstrap seeds only; the settings store wins for each exact identity. */
export function platformSeed(env: GateEnv): FeatureGatePlatformSettings {
  return {
    ...DEFAULT_FEATURE_GATE_SETTINGS,
    plan: isPlan(env.WORKSPACE_GATE_PLAN) ? env.WORKSPACE_GATE_PLAN : 'free',
    killSwitch: killSwitch(env.WORKSPACE_GATE_KILL),
    allowlist: allowlist(env.WORKSPACE_GATE_ALLOW),
  };
}

export function workspaceSeed(env: GateEnv, workspaceId: string): WorkspaceFeatureGateOverrides {
  const override = workspaceOverride(env.WORKSPACE_GATE_OVERRIDES, workspaceId);
  return {
    ...(override.plan ? { plan: override.plan } : {}),
    ...(override.disabled ? { disabled: true } : {}),
    ...(override.quotaExhausted ? { quotaExhausted: true } : {}),
    ...(Object.keys(override.features ?? {}).length ? { features: override.features } : {}),
  };
}

function gateConfigFromSettings(
  platform: FeatureGatePlatformSettings,
  workspace: WorkspaceFeatureGateOverrides,
): GateConfig {
  return {
    plan: workspace.plan ?? platform.plan,
    disabled: platform.disabled || workspace.disabled === true,
    quotaExhausted: platform.quotaExhausted || workspace.quotaExhausted === true,
    killSwitch: new Set(platform.killSwitch),
    allowlist: platform.allowlist,
    overrides: { ...platform.overrides, ...workspace.features },
    planEntitlements: platform.planEntitlements,
  };
}

function resolveWithConfig(config: GateConfig, actor: GateActor): Record<FeatureKey, FeatureDecision> {
  return Object.fromEntries(featureKeys.map(key => {
    const decision = evaluateFeature(key, config, actor);
    if (decision.allowed && !roleAllows(featureRegistry[key].access, actor)) {
      return [key, { allowed: false, denial: 'feature_unavailable', source: 'workspace' } satisfies FeatureDecision];
    }
    return [key, decision];
  })) as Record<FeatureKey, FeatureDecision>;
}

/** Pure seed resolver retained for unit tests and bootstrap parsing; request paths use resolveRuntimeGate. */
export function gateConfig(env: GateEnv, workspaceId: string): GateConfig {
  return gateConfigFromSettings(platformSeed(env), workspaceSeed(env, workspaceId));
}

export function resolveFeatures(env: GateEnv, actor: GateActor): Record<FeatureKey, FeatureDecision> {
  return resolveWithConfig(gateConfig(env, actor.workspaceId), actor);
}

export const platformGateIdentity = { group: 'feature-gates', scope: { type: 'platform' }, key: 'policy' } as const;

export function workspaceGateIdentity(workspaceId: string) {
  return { group: 'feature-gates', scope: { type: 'workspace', workspaceId }, key: 'overrides' } as const;
}

export function projectGatePolicy(platform: FeatureGatePlatformSettings, workspace: WorkspaceFeatureGateOverrides, actor: GateActor) {
  const config = gateConfigFromSettings(platform, workspace);
  return { plan: config.plan, features: resolveWithConfig(config, actor) };
}

export function readPlatformGatePolicy(settings: ReturnType<typeof createRuntimeSettings>, env: GateEnv) {
  return settings.getDocument(platformGateIdentity, { seed: platformSeed(env) });
}

/** Read the platform and exact-workspace documents, then apply the unchanged gate and role order. */
export async function resolveRuntimeGate(database: D1Database | undefined, env: GateEnv, actor: GateActor) {
  if (!database) throw new RuntimeSettingsError('unavailable');
  const settings = createRuntimeSettings(database);
  try {
    const [platform, workspace] = await Promise.all([
      readPlatformGatePolicy(settings, env),
      settings.getDocument(workspaceGateIdentity(actor.workspaceId),
        { seed: workspaceSeed(env, actor.workspaceId) }),
    ]);
    return projectGatePolicy(platform.value, workspace.value, actor);
  } catch {
    // A malformed/stale persisted document is an availability failure, never a reason to use env seeds.
    throw new RuntimeSettingsError('unavailable');
  }
}

export async function resolveRuntimeFeatures(database: D1Database | undefined, env: GateEnv, actor: GateActor) {
  return (await resolveRuntimeGate(database, env, actor)).features;
}

/** API adapter gates are read-only; a viewer actor cannot grant any write/manage capability. */
export async function workspaceFeatureAllowed(database: D1Database | undefined, env: GateEnv,
  workspaceId: string, key: FeatureKey): Promise<boolean> {
  const viewer: GateActor = { workspaceId, role: 'viewer', canWritePolicy: false, canManageMembers: false };
  return (await resolveRuntimeFeatures(database, env, viewer))[key].allowed;
}
