import { describe, expect, it } from 'vitest';
import { procurementDecision, procurementFeatureAccess, procurementFeatures, requireProcurementFeature } from '../src/procurement/access';

describe('procurement entitlements', () => {
  it('keeps the record, citations and the published brief public', () => {
    for (const feature of ['record', 'citations', 'briefArtifact'] as const) {
      expect(procurementFeatureAccess[feature]).toBe('public');
      expect(procurementDecision(feature, { authenticated: false })).toEqual({ allowed: true, basis: 'public' });
    }
  });

  it('gates watch, in-app alerts, organization watch and brief creation', () => {
    for (const feature of ['watch', 'alerts', 'organizationWatch', 'briefCreation'] as const) {
      expect(procurementFeatureAccess[feature]).toBe('gated');
      expect(procurementDecision(feature, { authenticated: false })).toMatchObject({ allowed: false, denial: 'sign-in' });
      expect(procurementDecision(feature, { authenticated: true })).toEqual({ allowed: true, basis: 'authenticated' });
      expect(() => requireProcurementFeature(feature, { authenticated: false })).toThrow();
    }
  });

  it('declares every procurement feature', () => {
    expect(procurementFeatures).toHaveLength(7);
    expect(Object.keys(procurementFeatureAccess).sort()).toEqual([...procurementFeatures].sort());
  });
});
