import type { AdminDailyRefresh, AdminDailySource } from '../../../src/admin/daily-refresh';
import type { AdminAttempt, AdminOverview, AdminPipeline } from '../../../src/admin/monitoring';
import type { SourceLaneExpectationProjection } from '../../../src/admin/monitoring-health';
import { expectedPublicationSlot, monitoredStagingPublications } from '../../../src/admin/publication-monitoring';
import inventory from '../../../src/routes/pipeline-inventory.json';

export type FreshnessStatus = 'current' | 'stale' | 'unknown';
export const registryFreshnessStates = ['current', 'stale', 'unknown', 'unmonitored', 'local'] as const;
export type RegistryFreshness = typeof registryFreshnessStates[number];
export const registryFreshnessLabels = {
  en: {
    current: 'Current', stale: 'Overdue', unknown: 'No verdict yet',
    unmonitored: 'Not monitored', local: 'Local only',
  },
  fr: {
    current: 'À jour', stale: 'En retard', unknown: 'Aucun verdict',
    unmonitored: 'Non surveillé', local: 'Local seulement',
  },
};

export type EvidenceSource = 'staging' | 'production' | 'daily' | 'local' | 'none';
export type AttemptOutcome = 'succeeded' | 'degraded' | 'failed' | 'retained' | 'running' | 'not-run' | 'unknown';
export type UnknownReason = 'awaiting-first-run' | 'no-rule' | 'evidence-unavailable' | 'read-error';

type Publication = typeof monitoredStagingPublications[number];
type RegistryCheck = {
  scope: string;
  label?: Publication['scope'];
  source: EvidenceSource;
  status: FreshnessStatus | 'unmonitored';
  verifiedAt: string | null;
  attemptedAt?: string | null;
  outcome?: AdminAttempt['status'] | AdminDailySource['status'];
  retained?: boolean;
  publisherStatus?: number;
  reason?: UnknownReason;
  sourceLaneExpectation?: SourceLaneExpectationProjection;
};

export type FamilyEvidence = {
  status: RegistryFreshness;
  source: EvidenceSource;
  partial: boolean;
  scope: { covered: number; total: number; partial: boolean };
  checks: RegistryCheck[];
  attempt: AttemptOutcome;
  retained: boolean;
  reason?: UnknownReason;
};

type ServingEvidence = { lastRunAt: string; freshness?: { status: FreshnessStatus; reason?: string } };
type StagingFreshness = { status: FreshnessStatus; expectedAt: string | null; reason?: UnknownReason };
type AdminOverviewWithSourceLaneExpectations = AdminOverview & {
  sourceLaneExpectations?: readonly SourceLaneExpectationProjection[];
};

const localFamilies = new Set(inventory.pipelines.filter(pipeline => pipeline.status === 'local').map(pipeline => pipeline.id));

const dailyFamilies = [
  { id: 'REG-01', scopes: ['consultations'], partial: false },
  { id: 'REG-05', scopes: ['outcomes'], partial: true },
  { id: 'FIN-06', scopes: ['nserc', 'esdc'], partial: true },
  { id: 'PAR-13', scopes: ['house'], partial: true },
] as const;

function expectedDailySlot(now: number, hour: number, minute: number, graceMinutes = 60) {
  const slot = new Date(now);
  slot.setUTCHours(hour, minute, 0, 0);
  if (slot.getTime() + graceMinutes * 60_000 > now) slot.setUTCDate(slot.getUTCDate() - 1);
  return slot;
}

function evidenceFreshness(value: string | null | undefined, expected: Date, now: number): FreshnessStatus {
  const observed = Date.parse(value ?? '');
  if (!Number.isFinite(now) || !Number.isFinite(observed) || observed > now) return 'unknown';
  return observed >= expected.getTime() ? 'current' : 'stale';
}

function archiveFreshness(
  collection: string, archive: AdminPipeline['lastVerifiedArchive'], checkedAt: string, graceMinutes?: number,
): StagingFreshness {
  const now = Date.parse(checkedAt);
  const graceAdjustment = graceMinutes === undefined ? 0 : 60_000 - graceMinutes * 60_000;
  const slot = expectedPublicationSlot(collection, now + graceAdjustment);
  if (!Number.isFinite(now)) return { status: 'unknown', expectedAt: null, reason: 'evidence-unavailable' };
  if (slot === null) return { status: 'unknown', expectedAt: null, reason: 'no-rule' };
  const expected = new Date(slot);
  if (!archive) return { status: 'unknown', expectedAt: expected.toISOString(), reason: 'awaiting-first-run' };
  const observed = Date.parse(archive.observedAt ?? archive.occurredAt);
  if (!Number.isFinite(observed) || observed > now) {
    return { status: 'unknown', expectedAt: expected.toISOString(), reason: 'evidence-unavailable' };
  }
  return {
    status: observed >= expected.getTime() ? 'current' : 'stale',
    expectedAt: expected.toISOString(),
  };
}

function laneSettingState(expectation: SourceLaneExpectationProjection | undefined) {
  if (!expectation) return { status: 'unknown' as const, reason: 'no-rule' as const };
  if (expectation.state === 'invalid' || expectation.state === 'unavailable') {
    return { status: 'unknown' as const, reason: 'evidence-unavailable' as const };
  }
  if (expectation.state === 'unmapped' || !expectation.value) {
    return { status: 'unknown' as const, reason: 'no-rule' as const };
  }
  if (expectation.monitoring === 'not-monitored') return { status: 'unmonitored' as const, reason: undefined };
  if (expectation.monitoring !== 'monitored' || expectation.drift.cadence !== 'match') {
    return { status: 'unknown' as const, reason: 'no-rule' as const };
  }
  return { status: 'configured' as const, reason: undefined };
}

export function stagingFreshness(pipeline: AdminPipeline, checkedAt: string): StagingFreshness {
  const publication = pipeline.environment === 'staging'
    && monitoredStagingPublications.find(({ id }) => id === pipeline.id);
  if (!publication) return { status: 'unknown', expectedAt: null, reason: 'no-rule' };
  return archiveFreshness(publication.collection, pipeline.lastVerifiedArchive, checkedAt);
}

export function countPipelinesNeedingAttention(pipelines: readonly AdminPipeline[]) {
  return pipelines.filter(row => row.schedule.state === 'missing' || (row.health !== 'healthy' && row.health !== 'running')).length;
}

function attemptOutcome(outcome: RegistryCheck['outcome'] | undefined): AttemptOutcome {
  if (outcome === 'complete' || outcome === 'published') return 'succeeded';
  if (outcome === 'degraded') return 'degraded';
  if (outcome === 'failed') return 'failed';
  if (outcome === 'running') return 'running';
  if (outcome === 'unknown') return 'unknown';
  return 'not-run';
}

function summarizeAttempt(checks: readonly RegistryCheck[]) {
  const attempted = checks.filter(check => check.attemptedAt)
    .sort((left, right) => Date.parse(right.attemptedAt ?? '') - Date.parse(left.attemptedAt ?? ''))[0];
  const retained = checks.some(check => check.retained);
  const attempt = attempted ? attemptOutcome(attempted.outcome) : retained ? 'retained' : 'not-run';
  return { attempt, retained };
}

function commonReason(checks: readonly RegistryCheck[]): UnknownReason {
  if (checks.some(check => check.reason === 'read-error')) return 'read-error';
  if (checks.some(check => check.reason === 'evidence-unavailable')) return 'evidence-unavailable';
  if (checks.some(check => check.reason === 'awaiting-first-run')) return 'awaiting-first-run';
  if (!checks.length) return 'no-rule';
  return 'no-rule';
}

function familyEvidence(source: EvidenceSource, hintedPartial: boolean, checks: RegistryCheck[]): FamilyEvidence {
  const status: RegistryFreshness = checks.some(check => check.status === 'stale') ? 'stale'
    : checks.some(check => check.status === 'unknown') ? 'unknown'
      : checks.length > 0 && checks.every(check => check.status === 'unmonitored') ? 'unmonitored' : 'current';
  const covered = checks.filter(check => check.verifiedAt).length;
  const partial = hintedPartial || covered < checks.length;
  const { attempt, retained } = summarizeAttempt(checks);
  return {
    status, source, partial, scope: { covered, total: checks.length, partial }, checks, attempt, retained,
    reason: status === 'unknown' ? commonReason(checks) : undefined,
  };
}

function publicationEvidence(
  publication: Publication,
  checkedAt: string,
  pipeline?: AdminPipeline,
  laneExpectations?: readonly SourceLaneExpectationProjection[],
): FamilyEvidence {
  const source: EvidenceSource = localFamilies.has(publication.id) ? 'local' : 'staging';
  const scopes = pipeline?.publicationScopes
    ?? (pipeline ? [{ collection: publication.collection, latestAttempt: pipeline.latestAttempt, lastVerifiedArchive: pipeline.lastVerifiedArchive }]
      : publication.collections.map(collection => ({ collection, latestAttempt: null, lastVerifiedArchive: null })));
  const checks = scopes.map(scope => {
    const sourceLaneExpectation = laneExpectations?.find(expectation => expectation.jobId === `publications.${scope.collection}`);
    const laneState = laneExpectations ? laneSettingState(sourceLaneExpectation) : null;
    const freshness = laneExpectations && laneState?.status === 'configured' && sourceLaneExpectation?.value
      ? archiveFreshness(scope.collection, scope.lastVerifiedArchive, checkedAt, sourceLaneExpectation.value.graceMinutes)
      : archiveFreshness(scope.collection, scope.lastVerifiedArchive, checkedAt);
    const archive = scope.lastVerifiedArchive;
    const outcome = scope.latestAttempt?.status ?? 'unknown';
    return {
      scope: scope.collection, label: publication.scope, source,
      status: laneState?.status === 'unmonitored' ? 'unmonitored' as const
        : laneState && laneState.status !== 'configured' ? 'unknown' as const : freshness.status,
      verifiedAt: archive?.observedAt ?? archive?.occurredAt ?? null,
      outcome, attemptedAt: scope.latestAttempt?.occurredAt,
      retained: Boolean(archive) && (outcome === 'failed' || outcome === 'degraded'),
      reason: scope.readError ? 'read-error' as const : laneState && laneState.status !== 'configured'
        ? laneState.reason : freshness.reason,
      sourceLaneExpectation,
    };
  });
  return familyEvidence(source, publication.partial, checks);
}

export function inventoryEvidence(
  overview: AdminOverviewWithSourceLaneExpectations,
  serving: ServingEvidence | null,
  daily?: AdminDailyRefresh,
) {
  const evidence: Partial<Record<string, FamilyEvidence>> = {};
  if (overview.mode !== 'live') return evidence;

  const servingStatus = serving?.freshness?.status ?? 'unknown';
  evidence['LAW-01'] = familyEvidence('production', false, [{
    scope: 'statutes', source: 'production', status: servingStatus, verifiedAt: serving?.lastRunAt ?? null,
    outcome: servingStatus === 'current' || servingStatus === 'stale' ? 'complete' : 'unknown',
    attemptedAt: serving?.freshness?.status ? serving.lastRunAt : null,
    reason: servingStatus === 'unknown' ? 'evidence-unavailable' : undefined,
  }]);
  for (const publication of monitoredStagingPublications) {
    const pipeline = overview.pipelines.find(row => row.id === publication.id && row.environment === 'staging');
    evidence[publication.id] = publicationEvidence(publication, overview.checkedAt, pipeline, overview.sourceLaneExpectations);
  }
  const now = Date.parse(overview.checkedAt);
  const report = daily?.state === 'available' ? daily : undefined;
  for (const { id, scopes, partial } of dailyFamilies) {
    const checks = scopes.map(scope => {
      const result = report?.sources.find(source => source.source === scope);
      const verifiedAt = result?.observedAt ?? result?.lastVerifiedAt ?? null;
      const unavailable = !report || result?.status === 'unknown';
      const laneId = ({ consultations: 'daily.consultations', nserc: 'daily.nserc', esdc: 'daily.esdc', house: 'daily.house' } as Record<string, string>)[scope];
      const sourceLaneExpectation = overview.sourceLaneExpectations?.find(expectation => expectation.jobId === laneId);
      const laneState = overview.sourceLaneExpectations ? laneSettingState(sourceLaneExpectation) : null;
      const graceMinutes = laneState?.status === 'configured' ? sourceLaneExpectation?.value?.graceMinutes : undefined;
      const expected = expectedDailySlot(now, 15, 15, graceMinutes);
      const evidenceStatus = unavailable ? 'unknown' : evidenceFreshness(verifiedAt, expected, now);
      const status: RegistryCheck['status'] = laneState?.status === 'unmonitored' ? 'unmonitored'
        : laneState && laneState.status !== 'configured' ? 'unknown' : evidenceStatus;
      return {
        scope, source: 'daily' as const, verifiedAt, status,
        outcome: result?.status ?? 'unknown',
        attemptedAt: result && result.status !== 'unknown' ? report?.occurredAt : undefined,
        retained: result?.retained, publisherStatus: result?.publisherStatus,
        reason: laneState && laneState.status !== 'configured' ? laneState.reason
          : unavailable ? 'evidence-unavailable' as const : result ? undefined : 'awaiting-first-run' as const,
        sourceLaneExpectation,
      };
    });
    evidence[id] = familyEvidence('daily', partial, checks);
  }
  return evidence;
}

type InventoryFamily = { id: string; status?: string };

export function inventoryFreshness(families: readonly InventoryFamily[], evidence: ReturnType<typeof inventoryEvidence>) {
  const counts = { current: 0, stale: 0, unknown: 0, unmonitored: 0, local: 0 };
  for (const { id, status } of uniqueFamilies(families)) {
    const found = evidence[id]?.status;
    const state = found ?? (status === 'local' ? 'local' : 'unmonitored');
    counts[state]++;
  }
  return counts;
}

function uniqueFamilies(families: readonly InventoryFamily[]) {
  return [...new Map(families.map(family => [family.id, family])).values()];
}

export function familyNeedsAttention(found: FamilyEvidence | undefined) {
  if (!found) return false;
  return found.status === 'stale' || found.status === 'unknown'
    || found.attempt === 'degraded' || found.attempt === 'failed' || found.attempt === 'running'
    || found.scope.covered < found.scope.total;
}

export function inventorySummary(families: readonly InventoryFamily[], evidence: ReturnType<typeof inventoryEvidence>) {
  const counts = inventoryFreshness(families, evidence);
  const unique = uniqueFamilies(families);
  const attention = unique.filter(({ id }) => familyNeedsAttention(evidence[id])).length;
  return {
    counts,
    total: unique.length,
    configured: counts.current + counts.stale + counts.unknown,
    usable: counts.current + counts.stale,
    attention,
  };
}
