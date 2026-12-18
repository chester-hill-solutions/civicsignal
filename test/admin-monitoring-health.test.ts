import { describe, expect, it } from 'vitest';
import {
  classifyMonitoringHealth,
  validateMonitoringLaneSettings,
  type LaneManifestReconciliation,
  type LaneObservationAttempt,
  type MonitoringHealthInput,
  type MonitoringLaneScope,
} from '../src/admin/monitoring-health';

const en: MonitoringLaneScope = { source: 'gazette-part-ii', language: 'en', partition: 'regular' };
const fr: MonitoringLaneScope = { source: 'gazette-part-ii', language: 'fr', partition: 'regular' };
const slot1 = '2026-12-01T10:00:00.000Z';
const slot2 = '2026-12-02T10:00:00.000Z';
const slot3 = '2026-12-03T10:00:00.000Z';
const slot4 = '2026-12-04T10:00:00.000Z';
const nowAfterSlot1 = '2026-12-01T12:00:00.000Z';
const nowAfterSlot2 = '2026-12-02T12:00:00.000Z';
const nowAfterSlot3 = '2026-12-03T12:00:00.000Z';
const nowBeforeSlot1 = '2026-12-01T09:00:00.000Z';

function settings(scope = en, expectedAt = [slot1, slot2, slot3, slot4]) {
  const result = validateMonitoringLaneSettings({
    scope,
    enabled: true,
    version: 'test-settings-v1',
    schedule: { kind: 'scheduled', timezone: 'UTC', expectedAt, graceMs: 60 * 60 * 1000 },
  });
  if (!result.valid) throw new Error(`Invalid fixture settings: ${result.errors.join(', ')}`);
  return result.settings;
}

function success(scope: MonitoringLaneScope, expectedAt: string, completedAt = '2026-12-01T10:10:00.000Z'): LaneObservationAttempt {
  return { scope, expectedAt, attemptedAt: completedAt, completedAt, outcome: 'succeeded' };
}

function reconciled(scope: MonitoringLaneScope, expectedAt: string, reconciledAt = '2026-12-01T10:15:00.000Z'): LaneManifestReconciliation {
  return { scope, expectedAt, reconciledAt, state: 'reconciled' };
}

const currentPositions = {
  officialHead: { cursor: 'official-head-10', through: '2026-12-01T10:10:00.000Z' },
  acquisition: { cursor: 'source-cursor-10', through: '2026-12-01T10:10:00.000Z' },
  indexing: { cursor: 'index-cursor-10', through: '2026-12-01T10:10:00.000Z' },
  matching: { cursor: 'match-cursor-10', through: '2026-12-01T10:10:00.000Z' },
  delivery: { cursor: 'delivery-cursor-10', through: '2026-12-01T10:10:00.000Z' },
};

function project(overrides: Partial<MonitoringHealthInput> = {}) {
  return classifyMonitoringHealth({ scope: en, now: nowAfterSlot1, ...overrides });
}

describe('local source-lane health projection', () => {
  it('marks a lane without configured settings not monitored', () => {
    const health = project();
    expect(health.acquisition.status).toBe('not-monitored');
    expect(health.allClearAllowed).toBe(false);
  });

  it('leaves a configured lane not checked without an observation and independent manifest', () => {
    const health = project({ settings: settings(), now: nowBeforeSlot1 });
    expect(health.acquisition.status).toBe('not-checked');
    expect(health.acquisition.lastSuccess).toBeNull();
    expect(health.acquisition.lastAttempt).toBeNull();
    expect(health.allClearAllowed).toBe(false);
  });

  it('classifies explicitly invalid runtime settings as not checked, not absent', () => {
    const health = project({
      settings: {
        scope: en,
        enabled: true,
        version: 'invalid-settings-v1',
        schedule: { kind: 'scheduled', timezone: 'UTC', expectedAt: [slot1], graceMs: 0 },
      },
      attempts: [success(en, slot1)],
      manifests: [reconciled(en, slot1)],
      positions: currentPositions,
    });
    expect(health.acquisition.status).toBe('not-checked');
    expect(health.settings).toBe('invalid');
    expect(health.allClearAllowed).toBe(false);
  });

  it('verifies a successful scheduled observation only with its independent lane manifest', () => {
    const health = project({
      settings: settings(),
      attempts: [success(en, slot1)],
      manifests: [reconciled(en, slot1)],
      positions: currentPositions,
      now: nowAfterSlot1,
    });
    expect(health.acquisition.status).toBe('verified');
    expect(health.acquisition.lastSuccess).toEqual({ expectedAt: slot1, completedAt: '2026-12-01T10:10:00.000Z' });
    expect(health.acquisition.coverageThrough).toBe('2026-12-01T10:10:00.000Z');
    expect(health.acquisition.nextExpectedCheck).toEqual({ expectedAt: slot2, graceEndsAt: '2026-12-02T11:00:00.000Z' });
    expect(health.allClearAllowed).toBe(true);
  });

  it('marks one missed grace window late and never allows all-clear', () => {
    const health = project({
      settings: settings(),
      attempts: [success(en, slot1)],
      manifests: [reconciled(en, slot1)],
      now: nowAfterSlot2,
    });
    expect(health.acquisition.status).toBe('late');
    expect(health.acquisition.lastSuccess?.expectedAt).toBe(slot1);
    expect(health.allClearAllowed).toBe(false);
  });

  it('marks two successive missed grace windows as a gap and never allows all-clear', () => {
    const health = project({
      settings: settings(),
      attempts: [success(en, slot1)],
      manifests: [reconciled(en, slot1)],
      now: nowAfterSlot3,
    });
    expect(health.acquisition.status).toBe('gap');
    expect(health.acquisition.affectedIntervals).toEqual([
      { from: slot2, to: slot3, reason: 'missed-scheduled-observation' },
      { from: slot3, to: slot4, reason: 'missed-scheduled-observation' },
    ]);
    expect(health.allClearAllowed).toBe(false);
  });

  it('marks a known uncovered failed or partial interval as a gap immediately', () => {
    const failed: LaneObservationAttempt = {
      scope: en,
      expectedAt: slot1,
      attemptedAt: '2026-12-01T10:20:00.000Z',
      outcome: 'partial',
      knownUncoveredIntervals: [{ id: 'item-17', from: '2026-12-01T09:00:00.000Z', to: '2026-12-01T10:00:00.000Z', reason: 'source page unavailable' }],
    };
    const health = project({ settings: settings(), attempts: [failed], now: nowAfterSlot1 });
    expect(health.acquisition.status).toBe('gap');
    expect(health.acquisition.lastFailure).toMatchObject({ outcome: 'partial', uncoveredIntervals: [{ id: 'item-17' }] });
    expect(health.acquisition.affectedIntervals).toContainEqual({
      from: '2026-12-01T09:00:00.000Z', to: '2026-12-01T10:00:00.000Z', reason: 'source page unavailable',
    });
    expect(health.allClearAllowed).toBe(false);
  });

  it('keeps English and French freshness independent', () => {
    const attempts = [success(en, slot1), success(fr, slot1)];
    const manifests = [reconciled(en, slot1)];
    const english = project({ settings: settings(en), attempts, manifests });
    const french = project({ scope: fr, settings: settings(fr), attempts, manifests });
    expect(english.acquisition.status).toBe('verified');
    expect(french.acquisition.status).toBe('late');
    expect(french.allClearAllowed).toBe(false);
  });

  it('keeps current acquisition separate from lagging processing positions', () => {
    const health = project({
      settings: settings(),
      attempts: [success(en, slot1)],
      manifests: [reconciled(en, slot1)],
      positions: {
        officialHead: { cursor: 'official-head-10', through: '2026-12-01T10:10:00.000Z' },
        acquisition: { cursor: 'source-cursor-10', through: '2026-12-01T10:10:00.000Z' },
        indexing: { cursor: 'index-cursor-9', through: '2026-12-01T09:00:00.000Z' },
        matching: { cursor: 'match-cursor-9', through: '2026-12-01T09:00:00.000Z' },
        delivery: { cursor: 'delivery-cursor-8', through: '2026-12-01T08:00:00.000Z' },
      },
    });
    expect(health.acquisition.status).toBe('verified');
    expect(health.processing).toEqual({ status: 'lagging', laggingStages: ['indexing', 'delivery'] });
    expect(health.allClearAllowed).toBe(false);
    expect(health.positions.officialHead?.cursor).toBe('official-head-10');
    expect(health.acquisition.coverageThrough).toBe('2026-12-01T10:10:00.000Z');
    expect(health.positions.acquisition?.cursor).toBe('source-cursor-10');
    expect(health.positions.matching?.cursor).toBe('match-cursor-9');
    expect(health.positions.delivery?.cursor).toBe('delivery-cursor-8');
  });
});
