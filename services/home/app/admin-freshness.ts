import type { AdminOverview, AdminPipeline } from '../../../src/admin/monitoring';

export type FreshnessStatus = 'current' | 'stale' | 'unknown';

type StagingFreshness = {
  status: FreshnessStatus;
  expectedAt: string | null;
};

const dailyPublications = new Set(['FIN-07', 'REG-16']);
const graceMs = 60 * 60_000;

export function stagingFreshness(pipeline: AdminPipeline, checkedAt: string): StagingFreshness {
  const checked = new Date(checkedAt);
  const now = checked.getTime();
  if (pipeline.environment !== 'staging' || !dailyPublications.has(pipeline.id) || !Number.isFinite(now)) {
    return { status: 'unknown', expectedAt: null };
  }

  // Both collections run at 14:30 UTC. Allow one hour for verification before requiring the latest occurrence.
  checked.setUTCHours(14, 30, 0, 0);
  if (checked.getTime() + graceMs > now) checked.setUTCDate(checked.getUTCDate() - 1);
  const expectedAt = checked.toISOString();
  const archiveTime = Date.parse(pipeline.lastVerifiedArchive?.occurredAt ?? '');
  if (!Number.isFinite(archiveTime) || archiveTime > now) return { status: 'unknown', expectedAt };
  return { status: archiveTime >= checked.getTime() ? 'current' : 'stale', expectedAt };
}

export function countPipelinesNeedingAttention(pipelines: readonly AdminPipeline[]) {
  return pipelines.filter(row => row.schedule.state === 'missing' || (row.health !== 'healthy' && row.health !== 'running')).length;
}

export function inventoryFreshness(
  families: readonly { id: string }[], overview: AdminOverview, statutes: FreshnessStatus,
) {
  if (overview.mode !== 'live') return null;

  const cihr = overview.pipelines.find(pipeline => pipeline.id === 'FIN-07');
  const evidence = new Map<string, FreshnessStatus>([
    ['LAW-01', statutes],
    ['FIN-07', cihr ? stagingFreshness(cihr, overview.checkedAt).status : 'unknown'],
    // The notices of compliance monitor covers one part of the Health Canada and PMRA family.
    ['REG-16', 'unknown'],
  ]);
  const counts = { current: 0, stale: 0, partialOrUnknown: 0, unmonitored: 0 };
  for (const id of new Set(families.map(family => family.id))) {
    const status = evidence.get(id);
    if (!status) counts.unmonitored++;
    else if (status === 'unknown') counts.partialOrUnknown++;
    else counts[status]++;
  }
  return counts;
}
