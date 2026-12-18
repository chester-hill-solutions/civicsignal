import type { WorkspaceRole } from '../../../src/web/workspace-role-policy';

/**
 * Commercial gate vocabulary. Keep feature keys stable: they are the contract
 * between the registry, plan entitlements, flags, middleware and route UI.
 */
export const featureKeys = [
  'workspace.core',
  'workspace.policy_files',
  'workspace.policy_view',
  'workspace.file_feed',
  'workspace.reader',
  'workspace.flags',
  'workspace.setup',
  'workspace.drafts',
  'workspace.provision_watch',
  'workspace.gazette_watch',
  'workspace.brief',
  'workspace.brief_ai',
  'workspace.usage',
  'workspace.members',
  'workspace.api_keys',
  'workspace.parlvu',
] as const;

export type FeatureKey = typeof featureKeys[number];
export type Plan = 'free' | 'metered' | 'enterprise';
export type FeatureAccess = 'read' | 'write' | 'manage';
export type DenialState = 'feature_unavailable' | 'plan_upgrade_required' | 'workspace_disabled' | 'quota_exhausted';

export type FeatureDefinition = {
  label: string;
  access: FeatureAccess;
  plans: Record<Plan, boolean>;
};

const freeFeature = { free: true, metered: true, enterprise: true } as const;
const paidFeature = { free: false, metered: true, enterprise: true } as const;
const darkFeature = { free: false, metered: false, enterprise: false } as const;

export const featureRegistry: Record<FeatureKey, FeatureDefinition> = {
  'workspace.core': { label: 'Workspace', access: 'read', plans: freeFeature },
  'workspace.policy_files': { label: 'Policy files', access: 'read', plans: freeFeature },
  'workspace.policy_view': { label: 'Policy file view', access: 'read', plans: freeFeature },
  'workspace.file_feed': { label: 'File feed', access: 'read', plans: freeFeature },
  'workspace.reader': { label: 'Reader', access: 'read', plans: freeFeature },
  'workspace.flags': { label: 'File flags', access: 'write', plans: freeFeature },
  'workspace.setup': { label: 'Policy file setup', access: 'write', plans: freeFeature },
  'workspace.drafts': { label: 'Setup drafts', access: 'write', plans: freeFeature },
  'workspace.provision_watch': { label: 'Provision watch', access: 'write', plans: freeFeature },
  // Manual Gazette checks are opt-in through runtime feature gates; no plan enables them by default.
  'workspace.gazette_watch': { label: 'Gazette watch', access: 'write', plans: darkFeature },
  'workspace.brief': { label: 'Brief', access: 'write', plans: freeFeature },
  'workspace.brief_ai': { label: 'AI-assisted brief', access: 'write', plans: paidFeature },
  'workspace.usage': { label: 'Usage', access: 'read', plans: freeFeature },
  'workspace.members': { label: 'Members', access: 'manage', plans: freeFeature },
  'workspace.api_keys': { label: 'API keys', access: 'manage', plans: freeFeature },
  'workspace.parlvu': { label: 'ParlVu live', access: 'read', plans: darkFeature },
};

export type GateConfig = {
  plan: Plan;
  disabled: boolean;
  quotaExhausted: boolean;
  killSwitch: ReadonlySet<FeatureKey | 'all'>;
  /** Positive workspace allowlists, evaluated before plan entitlement. */
  allowlist: Partial<Record<FeatureKey, readonly string[]>>;
  /** Per-workspace boolean overrides. false denies, true grants. */
  overrides: Partial<Record<FeatureKey, boolean>>;
  /** Optional settings-store entitlements; missing feature/plan entries use the registry. */
  planEntitlements?: Partial<Record<FeatureKey, Partial<Record<Plan, boolean>>>>;
};

export type FeatureDecision =
  | { allowed: true; source: 'allowlist' | 'override' | 'plan' }
  | { allowed: false; denial: DenialState; source: 'kill-switch' | 'override' | 'plan' | 'workspace' };

export type GateActor = {
  workspaceId: string;
  role: WorkspaceRole;
  canWritePolicy: boolean;
  canManageMembers: boolean;
};

export function evaluateFeature(key: FeatureKey, config: GateConfig, actor: GateActor): FeatureDecision {
  if (config.killSwitch.has('all') || config.killSwitch.has(key)) {
    return { allowed: false, denial: 'feature_unavailable', source: 'kill-switch' };
  }
  if (config.disabled) return { allowed: false, denial: 'workspace_disabled', source: 'workspace' };
  if (config.quotaExhausted) return { allowed: false, denial: 'quota_exhausted', source: 'workspace' };
  if (config.allowlist[key]?.includes(actor.workspaceId)) return { allowed: true, source: 'allowlist' };

  const override = config.overrides[key];
  if (override === true) return { allowed: true, source: 'override' };
  if (override === false) return { allowed: false, denial: 'feature_unavailable', source: 'override' };

  // The registry is the default for every feature and every plan.
  return (config.planEntitlements?.[key]?.[config.plan] ?? featureRegistry[key].plans[config.plan])
    ? { allowed: true, source: 'plan' }
    : { allowed: false, denial: 'plan_upgrade_required', source: 'plan' };
}

export function roleAllows(access: FeatureAccess, actor: GateActor) {
  if (access === 'read') return true;
  if (access === 'write') return actor.canWritePolicy;
  return actor.canManageMembers;
}

export function denialStatus(denial: DenialState) {
  return denial === 'plan_upgrade_required' ? 402 : denial === 'quota_exhausted' ? 429 : 403;
}

export function isFeatureKey(value: string): value is FeatureKey {
  return (featureKeys as readonly string[]).includes(value);
}
