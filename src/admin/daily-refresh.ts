import { z } from 'zod';
import { readJson, receiptKey, sourceInstance, sources, type ArchivedJsonReader, type Source } from '../../services/daily/report';

const runPrefix = 'daily/runs/daily-refresh-';
const retentionWindowMs = 7 * 86_400_000;
const pageSize = 64;
const instant = z.iso.datetime({ offset: true });
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const counts = z.number().int().nonnegative();
const sourceReceipt = z.object({ receiptKey: z.string(), receiptSha256: digest, observedAt: instant });
const childBase = z.object({ source: z.enum(sources), instanceId: z.string() });
const child = z.discriminatedUnion('status', [
  childBase.extend({ status: z.literal('published'), receipt: sourceReceipt }),
  childBase.extend({ status: z.enum(['failed', 'timed-out']), failure: z.object({ status: z.number().int().min(100).max(599).optional() }) }),
]);
const reportSchema = z.object({
  instanceId: z.string(), scheduledTime: z.number().int().positive(), scheduledAt: instant,
  status: z.enum(['complete', 'degraded', 'failed']), sources: z.array(child).length(sources.length),
  houseVerificationBasis: z.enum(['current', 'last-good']).nullable(),
  housePreservation: z.object({ unchanged: z.boolean().nullable(), receiptRetained: z.boolean(),
    lastGood: sourceReceipt.extend({ instanceId: z.string() }).nullable() }).nullable(),
  verification: z.union([z.object({ passed: counts, failed: counts, skipped: counts }),
    z.object({ error: z.object({ code: z.literal('verification-service-failed') }) })]),
});
const consultationReceipt = z.object({
  instanceId: z.string(), observedAt: instant, outcomes: z.object({
    coverage: z.enum(['complete', 'degraded']), verified: counts, failed: counts,
  }),
});

export type AdminDailySource = {
  source: Source | 'outcomes';
  status: 'published' | 'degraded' | 'failed' | 'timed-out' | 'unknown';
  observedAt: string | null;
  retained: boolean;
  publisherStatus?: number;
  editions?: number;
  failedChecks?: number;
};

export type AdminDailyRefresh =
  | { state: 'unavailable' | 'no-recent-report' }
  | { state: 'available'; instanceId: string; occurredAt: string; status: 'complete' | 'degraded' | 'failed';
      sources: AdminDailySource[]; verification: { passed: number; failed: number; skipped: number } | null };

interface DailyArchive extends ArchivedJsonReader {
  list(options: R2ListOptions): Promise<{ objects: { key: string }[]; truncated: boolean }>;
}
type DailyReport = z.infer<typeof reportSchema>;

async function listLatestReport(archive: DailyArchive, now: number) {
  const start = now - retentionWindowMs;
  const page = await archive.list({ prefix: runPrefix, startAfter: `${runPrefix}${start}.json`, limit: pageSize });
  if (page.truncated) throw new Error('Daily run list exceeded the observation limit.');
  let latest: { key: string; time: number } | null = null;
  for (const { key } of page.objects) {
    const match = /^daily\/runs\/daily-refresh-(\d{13})\.json$/u.exec(key);
    if (!match) continue;
    const time = Number(match[1]);
    if (time >= start && time <= now && (!latest || time > latest.time)) latest = { key, time };
  }
  return latest;
}

function sourceRows(report: DailyReport, now: number): AdminDailySource[] {
  const validSources = new Map(report.sources.map(entry => [entry.source, entry]));
  return sources.map(source => {
    const entry = validSources.get(source);
    if (!entry || entry.instanceId !== sourceInstance(source, report.scheduledTime)) throw new Error('Unmatched daily source.');
    if (entry.status === 'published') {
      if (entry.receipt.receiptKey !== receiptKey(source, entry.instanceId) || Date.parse(entry.receipt.observedAt) > now) {
        throw new Error('Unmatched daily source receipt.');
      }
      return { source, status: entry.status, observedAt: entry.receipt.observedAt, retained: false };
    }
    const preservation = report.housePreservation;
    const lastGood = source === 'house' && report.houseVerificationBasis === 'last-good' && preservation?.unchanged &&
      preservation.receiptRetained ? preservation.lastGood : null;
    const retained = !!lastGood && lastGood.receiptKey === receiptKey('house', lastGood.instanceId) &&
      Date.parse(lastGood.observedAt) < report.scheduledTime;
    return { source, status: entry.status, observedAt: retained ? lastGood.observedAt : null, retained,
      publisherStatus: entry.failure.status };
  });
}

async function readOutcomes(report: DailyReport, archive?: ArchivedJsonReader): Promise<AdminDailySource> {
  const unknown = { source: 'outcomes', status: 'unknown', observedAt: null, retained: false } as const;
  const entry = report.sources.find(source => source.source === 'consultations');
  if (entry?.status !== 'published' || !archive) return unknown;
  try {
    const { data, sha256 } = await readJson(archive, entry.receipt.receiptKey);
    const receipt = consultationReceipt.parse(data);
    if (sha256 !== entry.receipt.receiptSha256 || receipt.instanceId !== entry.instanceId ||
        receipt.observedAt !== entry.receipt.observedAt) return unknown;
    return { ...unknown, status: receipt.outcomes.coverage === 'complete' ? 'published' : 'degraded',
      observedAt: receipt.observedAt, editions: receipt.outcomes.verified, failedChecks: receipt.outcomes.failed };
  } catch {
    return unknown;
  }
}

export async function readDailyRefresh(archive?: DailyArchive, consultations?: ArchivedJsonReader, clock = new Date()): Promise<AdminDailyRefresh> {
  if (!archive) return { state: 'unavailable' };
  try {
    const now = clock.getTime();
    const latest = await listLatestReport(archive, now);
    if (!latest) return { state: 'no-recent-report' };
    const { data } = await readJson(archive, latest.key);
    const report = reportSchema.parse(data);
    if (report.scheduledTime !== latest.time || Date.parse(report.scheduledAt) !== latest.time ||
        report.instanceId !== `daily-refresh-${latest.time}`) return { state: 'unavailable' };
    const rows = sourceRows(report, now);
    const outcomes = await readOutcomes(report, consultations);
    return { state: 'available', instanceId: report.instanceId, occurredAt: report.scheduledAt,
      status: report.status, sources: [rows[0], outcomes, ...rows.slice(1)],
      verification: 'error' in report.verification ? null : report.verification };
  } catch {
    return { state: 'unavailable' };
  }
}
