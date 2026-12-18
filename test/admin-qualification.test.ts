import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildQualificationCards, compareOfficialManifest, type OfficialManifest } from '../src/admin/qualification';
import type { FamilyLedger, LedgerAttempt } from '../src/admin/pipeline-ledger';

const issue = JSON.parse(readFileSync('test/fixtures/gazette/week.json', 'utf8')).issues.find((entry: { part: string; language: string }) => entry.part === 'II' && entry.language === 'en');
const registryJob = JSON.parse(readFileSync('services/pipeline-control/jobs/gazette.refresh.json', 'utf8'));
const gazetteManifest: OfficialManifest = { source: 'gazette-part-ii', language: 'en', eventTypes: ['edition'], dateRange: { from: issue.issueDate, through: issue.issueDate }, events: [{ id: 'part-II-160-8-en', date: issue.issueDate, eventType: 'edition' }] };
const cardFor = (cards: ReturnType<typeof buildQualificationCards>, source: string, language = 'en' as const) => cards.find(card => card.source === source && card.language === language)!;
const attempt = (job: string, outcome: LedgerAttempt['outcome'], expectedAt: string, backfill = false): LedgerAttempt => ({
  job, collection: 'refresh', expectedAt, expectedAtUtc: expectedAt, expectedAtLocal: '', cronOwner: 'gazette', crons: ['0 15 * * SAT'], status: outcome, outcome, verdict: null, reasonCode: null, nextAction: null,
  action: { owner: 'gazette', runbook: 'docs/REFRESH.md', backfillAllowed: backfill, text: '' }, backfill,
  phases: { workflow: { state: 'complete', tone: 'ok' }, receipt: { state: 'verified', tone: 'ok' }, coverage: { state: 'complete', tone: 'ok' }, serving: { state: 'verified', tone: 'ok' } }, degradedPhases: [],
});
const ledger = (...allAttempts: LedgerAttempt[]): FamilyLedger => ({ attempts: allAttempts, allAttempts, latestAttempt: allAttempts[0] ?? null, lastVerified: null, serving: null, retained: false, degradedPhases: [], familyDegraded: false });
const gazetteJob = registryJob;

describe('local source qualification', () => {
  it('rejects malformed manifest, inconsistent events, and missing observations', () => {
    expect(compareOfficialManifest({ ...gazetteManifest, events: [] }, new Set())).toBeNull();
    expect(compareOfficialManifest({ ...gazetteManifest, dateRange: { from: '2026-99-01', through: '2026-99-02' } }, new Set())).toBeNull();
    expect(compareOfficialManifest({ ...gazetteManifest, events: [{ ...gazetteManifest.events[0], date: '2026-04-23' }] }, new Set())).toBeNull();
    const cards = buildQualificationCards({ manifests: [{ ...gazetteManifest, events: [] }], observed: new Map(), jobs: [gazetteJob], ledger: {} });
    const card = cardFor(cards, 'gazette-part-ii');
    expect(card.qualification).toBe('unqualified');
    expect(card.blockers).toContain('Independent official manifest is malformed or inconsistent.');
    expect(card.blockers).toContain('No observed-record set for this source and language.');
  });

  it('builds the real Gazette Part II language lane from the saved local issue manifest; missing registry stays unknown', () => {
    const cards = buildQualificationCards({ manifests: [gazetteManifest], observed: new Map([['gazette-part-ii:en', new Set(gazetteManifest.events.map(event => event.id))]]), jobs: [gazetteJob], ledger: {} });
    const card = cardFor(cards, 'gazette-part-ii');
    expect(card.eventTypes).toEqual(['edition']);
    expect(card.dateRange).toEqual({ from: '2026-04-22', through: '2026-04-22' });
    expect(card.cadence).toBe('Saturdays at 15:00 UTC');
    expect(card.gaps).toEqual([]);
    expect(card.qualification).toBe('unqualified');
    const noRegistry = buildQualificationCards({ manifests: [gazetteManifest], observed: new Map([['gazette-part-ii:en', new Set(gazetteManifest.events.map(event => event.id))]]), jobs: [], ledger: [] as unknown as Record<string, FamilyLedger> });
    expect(cardFor(noRegistry, 'gazette-part-ii').cadence).toBe('Cadence unknown');
  });

  it('keeps skipped occurrence beside only its successful, job-and-language-matched repair', () => {
    const skippedAt = '2026-04-25T15:00:00.000Z';
    const cards = buildQualificationCards({ manifests: [gazetteManifest], observed: new Map([['gazette-part-ii:en', new Set(gazetteManifest.events.map(event => event.id))]]), jobs: [gazetteJob], ledger: { gazette: ledger(attempt('gazette.refresh', 'skipped', skippedAt)) },
      replays: [
        { job: 'wrong-job', language: 'en', occurrence: skippedAt, expectedAt: skippedAt, outcome: 'succeeded' },
        { job: 'gazette.refresh', language: 'fr', occurrence: skippedAt, expectedAt: skippedAt, outcome: 'succeeded' },
        { job: 'gazette.refresh', language: 'en', occurrence: skippedAt, expectedAt: skippedAt, outcome: 'failed' },
        { job: 'gazette.refresh', language: 'en', occurrence: 'not-the-skipped-slot', expectedAt: skippedAt, outcome: 'succeeded' },
        { job: 'gazette.refresh', language: 'en', occurrence: skippedAt, expectedAt: skippedAt, outcome: 'succeeded' },
      ] });
    const card = cardFor(cards, 'gazette-part-ii');
    expect(card.recovery.state).toBe('replayed');
    expect(card.recovery.skippedAt).toBe(skippedAt);
    expect(card.recovery.detail.toLowerCase()).toContain('scheduled recovery remains unproven');
    expect(card.evidence.replayRuns).toBe(1);
    expect(card.qualification).toBe('replay-verified');
    expect(card.lastSuccess).toBeNull();
  });

  it('qualifies the latest scheduled completion only when it matches the latest successful ledger occurrence', () => {
    const expectedAt = '2026-04-25T15:00:00.000Z';
    const observedAt = '2026-04-25T15:03:00.000Z';
    const cards = buildQualificationCards({ manifests: [gazetteManifest], observed: new Map([['gazette-part-ii:en', new Set(gazetteManifest.events.map(event => event.id))]]), jobs: [gazetteJob], ledger: { gazette: ledger(attempt('gazette.refresh', 'succeeded', expectedAt)) },
      scheduledEvidence: [
        { job: 'gazette.refresh', language: 'en', expectedAt: '2026-04-18T15:00:00.000Z', observedAt: '2026-04-18T15:03:00.000Z', outcome: 'succeeded' },
        { job: 'gazette.refresh', language: 'en', expectedAt, observedAt, outcome: 'succeeded' },
      ] });
    const card = cardFor(cards, 'gazette-part-ii');
    expect(card.evidence.scheduledRuns).toBe(2);
    expect(card.lastSuccess).toBe(observedAt);
    expect(card.qualification).toBe('scheduled-shadow');
  });

  it('preserves the latest verified historical completion when a newer scheduled attempt fails', () => {
    const oldExpectedAt = '2026-04-18T15:00:00.000Z';
    const cards = buildQualificationCards({ manifests: [gazetteManifest], observed: new Map([['gazette-part-ii:en', new Set(gazetteManifest.events.map(event => event.id))]]), jobs: [gazetteJob], ledger: { gazette: ledger(attempt('gazette.refresh', 'failed', '2026-04-25T15:00:00.000Z', true), attempt('gazette.refresh', 'succeeded', oldExpectedAt)) },
      scheduledEvidence: [
        { job: 'gazette.refresh', language: 'en', expectedAt: oldExpectedAt, observedAt: '2026-04-18T15:04:00.000Z', outcome: 'succeeded' },
        { job: 'gazette.refresh', language: 'en', expectedAt: '2026-04-25T15:00:00.000Z', observedAt: null, outcome: 'failed' },
      ] });
    const card = cardFor(cards, 'gazette-part-ii');
    expect(card.lastSuccess).toBe('2026-04-18T15:04:00.000Z');
    expect(card.qualification).toBe('unqualified');
  });

  it('does not let stale scheduled success mask a later failure or skipped run', () => {
    const oldSuccessAt = '2026-04-18T15:00:00.000Z';
    const failedAt = '2026-04-25T15:00:00.000Z';
    const cards = buildQualificationCards({ manifests: [gazetteManifest], observed: new Map([['gazette-part-ii:en', new Set(gazetteManifest.events.map(event => event.id))]]), jobs: [gazetteJob], ledger: { gazette: ledger(attempt('gazette.refresh', 'failed', failedAt, true), attempt('gazette.refresh', 'succeeded', oldSuccessAt)) },
      scheduledEvidence: [
        { job: 'gazette.refresh', language: 'en', expectedAt: oldSuccessAt, observedAt: '2026-04-18T15:04:00.000Z', outcome: 'succeeded' },
        { job: 'gazette.refresh', language: 'en', expectedAt: failedAt, observedAt: null, outcome: 'failed' },
      ] });
    const card = cardFor(cards, 'gazette-part-ii');
    expect(card.lastSuccess).toBe('2026-04-18T15:04:00.000Z');
    expect(card.qualification).toBe('unqualified');
    expect(card.recovery.state).toBe('repair-available');
  });
});
