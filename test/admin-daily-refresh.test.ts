import { describe, expect, it, vi } from 'vitest';
import { readDailyRefresh } from '../src/admin/daily-refresh';
import { textSha256 } from '../src/corpora/text-store';
import { receiptKey, sourceInstance, sources } from '../services/daily/report';

const scheduledAt = '2026-12-03T15:15:26.000Z';
const scheduledTime = Date.parse(scheduledAt);
const now = new Date('2026-12-03T20:00:00Z');
const key = `daily/runs/daily-refresh-${scheduledTime}.json`;
const consultation = sourceInstance('consultations', scheduledTime);
const priorHouse = sourceInstance('house', Date.parse('2026-12-01T15:15:00.000Z'));

function object(value: unknown) {
  const bytes = Uint8Array.from(new TextEncoder().encode(JSON.stringify(value)));
  return { size: bytes.length, async arrayBuffer() { return bytes.buffer; } };
}

async function fixture() {
  const receipt = object({ instanceId: consultation, observedAt: scheduledAt,
    outcomes: { coverage: 'degraded', verified: 50, failed: 7 } });
  const sha256 = await textSha256(new Uint8Array(await receipt.arrayBuffer()));
  const data = {
    instanceId: `daily-refresh-${scheduledTime}`, scheduledAt, scheduledTime, status: 'degraded',
    sources: sources.map(source => {
      const instanceId = sourceInstance(source, scheduledTime);
      return source === 'house'
        ? { source, instanceId, status: 'failed', failure: { code: 'publisher-http', status: 403 } }
        : { source, instanceId, status: 'published', receipt: { receiptKey: receiptKey(source, instanceId), receiptSha256: sha256, observedAt: scheduledAt } };
    }),
    houseVerificationBasis: 'last-good',
    housePreservation: { unchanged: true, receiptRetained: true, lastGood: { instanceId: priorHouse,
      receiptKey: receiptKey('house', priorHouse), receiptSha256: 'b'.repeat(64), observedAt: '2026-12-01T15:16:05Z' } },
    verification: { passed: 9, failed: 0, skipped: 0, cases: [{ correlationIds: ['not returned'] }] },
  };
  const get = vi.fn(async () => object(data));
  const archive = { get, list: vi.fn(async () => ({ truncated: false, objects: [{ key },
    { key: `daily/runs/daily-refresh-${scheduledTime - 86_400_000}.json` }, { key: 'daily/runs/unrecognized.json' },
    { key: `daily/runs/daily-refresh-${now.getTime() + 1}.json` }] })) };
  return { archive, data, receipt, sha256 };
}

describe('combined daily Admin evidence', () => {
  it('shows a degraded phase and retained House data from the newest exact coordinator report', async () => {
    const { archive, receipt } = await fixture();
    const consultations = { get: vi.fn(async () => receipt) };
    expect(await readDailyRefresh(archive, consultations, now)).toEqual({
      state: 'available', instanceId: `daily-refresh-${scheduledTime}`, occurredAt: scheduledAt,
      status: 'degraded', verification: { passed: 9, failed: 0, skipped: 0 },
      sources: [
        { source: 'consultations', status: 'published', observedAt: scheduledAt, retained: false },
        { source: 'outcomes', status: 'degraded', observedAt: scheduledAt, editions: 50, failedChecks: 7, retained: false },
        { source: 'nserc', status: 'published', observedAt: scheduledAt, retained: false },
        { source: 'esdc', status: 'published', observedAt: scheduledAt, retained: false },
        { source: 'house', status: 'failed', observedAt: '2026-12-01T15:16:05Z', publisherStatus: 403, retained: true },
      ],
    });
    expect(archive.get.mock.calls).toEqual([[key]]);
    expect(consultations.get.mock.calls).toEqual([[receiptKey('consultations', consultation)]]);
  });

  it('keeps the published catalogue distinct when outcome receipt integrity fails', async () => {
    const { archive, data } = await fixture();
    data.housePreservation.receiptRetained = false;
    const result = await readDailyRefresh(archive, { async get() { return object({ instanceId: consultation, observedAt: scheduledAt,
      outcomes: { coverage: 'complete', verified: 51, failed: 0 } }); } }, now);
    expect(result).toMatchObject({ state: 'available', sources: [
      { source: 'consultations', status: 'published' }, { source: 'outcomes', status: 'unknown' },
      { source: 'nserc' }, { source: 'esdc' }, { source: 'house', status: 'failed', retained: false, observedAt: null },
    ] });
  });

  it('recovers prior verified dates for a timed-out child and an outcomes receipt with zero verified editions', async () => {
    const { archive, data, sha256 } = await fixture();
    const priorTime = scheduledTime - 86_400_000;
    const priorAt = new Date(priorTime).toISOString();
    const priorConsultation = sourceInstance('consultations', priorTime);
    const currentReceipt = object({ instanceId: consultation, observedAt: scheduledAt,
      outcomes: { coverage: 'degraded', verified: 0, failed: 7 } });
    const priorReceipt = object({ instanceId: priorConsultation, observedAt: priorAt,
      outcomes: { coverage: 'complete', verified: 50, failed: 0 } });
    const currentHash = await textSha256(new Uint8Array(await currentReceipt.arrayBuffer()));
    const priorHash = await textSha256(new Uint8Array(await priorReceipt.arrayBuffer()));
    archive.get.mockResolvedValueOnce(object({ ...data, sources: data.sources.map(row => row.source === 'nserc'
      ? { source: row.source, instanceId: row.instanceId, status: 'timed-out', failure: {} }
      : row.source === 'consultations' ? { ...row, receipt: { ...row.receipt, receiptSha256: currentHash } } : row) }));
    archive.get.mockResolvedValueOnce(object({ ...data, instanceId: `daily-refresh-${priorTime}`,
      scheduledAt: priorAt, scheduledTime: priorTime, sources: sources.map(source => {
        const instanceId = sourceInstance(source, priorTime);
        return { source, instanceId, status: 'published', receipt: { receiptKey: receiptKey(source, instanceId),
          receiptSha256: source === 'consultations' ? priorHash : sha256, observedAt: priorAt } };
      }) }));
    const result = await readDailyRefresh(archive, { async get(key) {
      return key === receiptKey('consultations', priorConsultation) ? priorReceipt : currentReceipt;
    } }, now);
    expect(result).toMatchObject({ state: 'available', occurredAt: scheduledAt, sources: expect.arrayContaining([
      { source: 'nserc', status: 'timed-out', observedAt: null, publisherStatus: undefined, lastVerifiedAt: priorAt, retained: false },
      { source: 'outcomes', status: 'degraded', observedAt: null, editions: 0, failedChecks: 7, lastVerifiedAt: priorAt, retained: false },
    ]) });
    expect(archive.get.mock.calls).toEqual([[key], [`daily/runs/daily-refresh-${priorTime}.json`]]);
  });

  it('does not present older, incomplete, or mismatched report reads as the latest result', async () => {
    const { archive, data } = await fixture();
    archive.list.mockResolvedValueOnce({ truncated: true, objects: [{ key }] });
    expect(await readDailyRefresh(archive, undefined, now)).toEqual({ state: 'unavailable' });
    expect(archive.get).not.toHaveBeenCalled();
    archive.list.mockResolvedValueOnce({ truncated: false, objects: [] });
    expect(await readDailyRefresh(archive, undefined, now)).toEqual({ state: 'no-recent-report' });
    archive.get.mockResolvedValueOnce(object({ ...data, sources: data.sources.map(row => row.source === 'nserc'
      ? { ...row, receipt: { ...row.receipt, observedAt: '2026-12-02T15:15:26.000Z' } } : row) }));
    expect(await readDailyRefresh(archive, undefined, now)).toEqual({ state: 'unavailable' });
    data.sources[0].instanceId = 'different-instance';
    expect(await readDailyRefresh(archive, undefined, now)).toEqual({ state: 'unavailable' });
  });
});
