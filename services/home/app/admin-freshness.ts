import type { AdminDailyRefresh, AdminDailySource } from '../../../src/admin/daily-refresh';
import type { AdminAttempt, AdminOverview, AdminPipeline } from '../../../src/admin/monitoring';
import { expectedPublicationSlot, monitoredStagingPublications } from '../../../src/admin/publication-monitoring';

export type FreshnessStatus = 'current' | 'stale' | 'unknown';
export const registryFreshnessStates = ['current', 'stale', 'partial', 'unknown', 'unmonitored'] as const;
export type RegistryFreshness = typeof registryFreshnessStates[number];
export const registryFreshnessLabels = {
  en: { current: 'Current', stale: 'Stale', partial: 'Partial coverage', unknown: 'Unknown', unmonitored: 'No Admin freshness check' },
  fr: { current: 'À jour', stale: 'En retard', partial: 'Couverture partielle', unknown: 'Inconnu', unmonitored: 'Sans contrôle dans Admin' },
};

type Publication = typeof monitoredStagingPublications[number];
type RegistryCheck = ({ scope: 'statutes' | AdminDailySource['source'] } | {
  scope: Publication['collection']; label: Publication['scope'];
}) & {
  status: FreshnessStatus;
  verifiedAt: string | null;
  attemptedAt?: string | null;
  outcome?: AdminAttempt['status'] | AdminDailySource['status'];
  retained?: boolean;
  publisherStatus?: number;
};

type FamilyEvidence = {
  status: Exclude<RegistryFreshness, 'unmonitored'>;
  environment: AdminPipeline['environment'];
  partial: boolean;
  checks: RegistryCheck[];
};

type ServingEvidence = { lastRunAt: string; freshness?: { status: FreshnessStatus } };

type StagingFreshness = {
  status: FreshnessStatus;
  expectedAt: string | null;
};

const dailyFamilies = [
  { id: 'REG-01', scopes: ['consultations'], partial: false },
  { id: 'REG-05', scopes: ['outcomes'], partial: true },
  { id: 'FIN-06', scopes: ['nserc', 'esdc'], partial: true },
  { id: 'PAR-13', scopes: ['house'], partial: true },
] as const;

function expectedDailySlot(now: number, hour: number, minute: number) {
  const slot = new Date(now);
  slot.setUTCHours(hour, minute, 0, 0);
  if (slot.getTime() + 3_600_000 > now) slot.setUTCDate(slot.getUTCDate() - 1);
  return slot;
}

function evidenceFreshness(value: string | null | undefined, expected: Date, now: number): FreshnessStatus {
  const observed = Date.parse(value ?? '');
  if (!Number.isFinite(now) || !Number.isFinite(observed) || observed > now) return 'unknown';
  return observed >= expected.getTime() ? 'current' : 'stale';
}

export function stagingFreshness(pipeline: AdminPipeline, checkedAt: string): StagingFreshness {
  const now = Date.parse(checkedAt);
  const publication = pipeline.environment === 'staging' && monitoredStagingPublications.find(({ id }) => id === pipeline.id);
  const slot = publication ? expectedPublicationSlot(publication.collection, now) : null;
  if (slot === null) return { status: 'unknown', expectedAt: null };
  const expected = new Date(slot);
  return { status: evidenceFreshness(pipeline.lastVerifiedArchive?.occurredAt, expected, now), expectedAt: expected.toISOString() };
}

export function countPipelinesNeedingAttention(pipelines: readonly AdminPipeline[]) {
  return pipelines.filter(row => row.schedule.state === 'missing' || (row.health !== 'healthy' && row.health !== 'running')).length;
}

function familyEvidence(environment: FamilyEvidence['environment'], partial: boolean, checks: RegistryCheck[]): FamilyEvidence {
  const status = checks.some(check => check.status === 'stale') ? 'stale'
    : checks.some(check => check.status === 'unknown') ? 'unknown' : partial ? 'partial' : 'current';
  return { environment, partial, status, checks };
}

function publicationEvidence(publication: Publication, checkedAt: string, pipeline?: AdminPipeline) {
  const archive = pipeline?.lastVerifiedArchive;
  return familyEvidence('staging', publication.partial, [{ scope: publication.collection, label: publication.scope,
    status: pipeline ? stagingFreshness(pipeline, checkedAt).status : 'unknown',
    verifiedAt: archive?.observedAt ?? archive?.occurredAt ?? null, outcome: pipeline?.latestAttempt?.status ?? 'unknown',
    attemptedAt: pipeline?.latestAttempt?.occurredAt,
  }]);
}

export function inventoryEvidence(overview: AdminOverview, serving: ServingEvidence | null, daily?: AdminDailyRefresh) {
  const evidence: Partial<Record<string, FamilyEvidence>> = {};
  if (overview.mode !== 'live') return evidence;

  evidence['LAW-01'] = familyEvidence('production', false, [{
    scope: 'statutes', status: serving?.freshness?.status ?? 'unknown', verifiedAt: serving?.lastRunAt ?? null,
  }]);
  for (const publication of monitoredStagingPublications) {
    const pipeline = overview.pipelines.find(row => row.id === publication.id && row.environment === 'staging');
    evidence[publication.id] = publicationEvidence(publication, overview.checkedAt, pipeline);
  }
  const now = Date.parse(overview.checkedAt);
  const expected = expectedDailySlot(now, 15, 15);
  const report = daily?.state === 'available' ? daily : undefined;
  for (const { id, scopes, partial } of dailyFamilies) {
    evidence[id] = familyEvidence('staging', partial, scopes.map(scope => {
      const result = report?.sources.find(source => source.source === scope);
      const verifiedAt = result?.observedAt ?? result?.lastVerifiedAt ?? null;
      return { scope, verifiedAt, status: result?.status === 'unknown' ? 'unknown' : evidenceFreshness(verifiedAt, expected, now),
        outcome: result?.status ?? 'unknown',
        attemptedAt: result && result.status !== 'unknown' ? report?.occurredAt : undefined,
        retained: result?.retained, publisherStatus: result?.publisherStatus };
    }));
  }
  return evidence;
}

export function inventoryFreshness(families: readonly { id: string }[], evidence: ReturnType<typeof inventoryEvidence>) {
  const counts = { current: 0, stale: 0, partial: 0, unknown: 0, unmonitored: 0 };
  for (const id of new Set(families.map(family => family.id))) counts[evidence[id]?.status ?? 'unmonitored']++;
  return counts;
}
