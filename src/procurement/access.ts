/**
 * Procurement entitlements.
 *
 * The record is public. Watch, in-app alerts, organization watch and brief
 * creation are gated; the published brief artifact is public. This module is the
 * contract the home route/gate uses; it does not implement the sign-in flow.
 */

export const procurementFeatures = [
  'record', 'citations', 'briefArtifact', 'watch', 'alerts', 'organizationWatch', 'briefCreation',
] as const;
export type ProcurementFeature = typeof procurementFeatures[number];

export const procurementFeatureAccess: Record<ProcurementFeature, 'public' | 'gated'> = {
  record: 'public',
  citations: 'public',
  briefArtifact: 'public',
  watch: 'gated',
  alerts: 'gated',
  organizationWatch: 'gated',
  briefCreation: 'gated',
};

export type ProcurementActor = { authenticated: boolean };
export type ProcurementDecision =
  | { allowed: true; basis: 'public' | 'authenticated' }
  | { allowed: false; denial: 'sign-in'; feature: ProcurementFeature };

export class ProcurementAccessError extends Error {
  constructor(readonly feature: ProcurementFeature, readonly status: 401 | 403, message: string) {
    super(message);
    this.name = 'ProcurementAccessError';
  }
}

export function procurementDecision(feature: ProcurementFeature, actor: ProcurementActor): ProcurementDecision {
  if (procurementFeatureAccess[feature] === 'public') return { allowed: true, basis: 'public' };
  return actor.authenticated
    ? { allowed: true, basis: 'authenticated' }
    : { allowed: false, denial: 'sign-in', feature };
}

export function requireProcurementFeature(feature: ProcurementFeature, actor: ProcurementActor): void {
  const decision = procurementDecision(feature, actor);
  if (!decision.allowed) throw new ProcurementAccessError(feature, 401, 'Sign in to use this procurement feature.');
}