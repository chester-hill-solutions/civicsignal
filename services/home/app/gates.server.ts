import { evaluateFeature, featureKeys, featureRegistry, isFeatureKey, roleAllows, type FeatureDecision, type FeatureKey, type GateActor,
  type GateConfig, type Plan } from './gates';

type GateEnv = {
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

function killSwitch(value: string | undefined) {
  const keys = new Set<FeatureKey | 'all'>();
  for (const entry of (value ?? '').split(',').map(item => item.trim()).filter(Boolean)) {
    if (entry === 'all' || isFeatureKey(entry)) keys.add(entry);
  }
  return keys;
}

function allowlist(value: string | undefined) {
  const parsed = parseJson(value);
  const result: Partial<Record<FeatureKey, readonly string[]>> = {};
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return result;
  for (const [key, ids] of Object.entries(parsed as Record<string, unknown>)) {
    if (!isFeatureKey(key) || !Array.isArray(ids)) continue;
    const workspaces = ids.filter((id): id is string => typeof id === 'string' && id.length > 0);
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
  return {
    plan: typeof candidate.plan === 'string' && isPlan(candidate.plan) ? candidate.plan : undefined,
    disabled: candidate.disabled === true,
    quotaExhausted: candidate.quotaExhausted === true,
    features: candidate.features && typeof candidate.features === 'object' && !Array.isArray(candidate.features)
      ? candidate.features : undefined,
  };
}

export function gateConfig(env: GateEnv, workspaceId: string): GateConfig {
  const override = workspaceOverride(env.WORKSPACE_GATE_OVERRIDES, workspaceId);
  const overrides: Partial<Record<FeatureKey, boolean>> = {};
  for (const [key, allowed] of Object.entries(override.features ?? {})) {
    if (isFeatureKey(key) && typeof allowed === 'boolean') overrides[key] = allowed;
  }
  const plan = override.plan ?? (isPlan(env.WORKSPACE_GATE_PLAN) ? env.WORKSPACE_GATE_PLAN : 'free');
  return {
    plan,
    disabled: override.disabled === true,
    quotaExhausted: override.quotaExhausted === true,
    killSwitch: killSwitch(env.WORKSPACE_GATE_KILL),
    allowlist: allowlist(env.WORKSPACE_GATE_ALLOW),
    overrides,
  };
}

export function resolveFeatures(env: GateEnv, actor: GateActor): Record<FeatureKey, FeatureDecision> {
  const config = gateConfig(env, actor.workspaceId);
  return Object.fromEntries(featureKeys.map(key => {
    const decision = evaluateFeature(key, config, actor);
    if (decision.allowed && !roleAllows(featureRegistry[key].access, actor)) {
      return [key, { allowed: false, denial: 'feature_unavailable', source: 'workspace' } satisfies FeatureDecision];
    }
    return [key, decision];
  })) as Record<FeatureKey, FeatureDecision>;
}
