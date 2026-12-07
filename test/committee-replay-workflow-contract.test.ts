import { beforeEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const runArchiveRefresh = vi.fn();
const archiveGateway = vi.fn(() => vi.fn());

vi.mock('@cloudflare/containers', () => ({
  Container: class {},
  getContainer: vi.fn(),
}));

vi.mock('cloudflare:workers', () => ({
  WorkflowEntrypoint: class {
    env: unknown;
    constructor(ctx: { env: unknown }) { this.env = ctx.env; }
  },
}));

vi.mock('../services/weekly-archive/refresh', async () => {
  const { z } = await import('zod');
  return {
    archiveGateway,
    occurrence: z.number().int().positive().lt(4102444800000),
    runArchiveRefresh,
  };
});

const { CommitteeReplay } = await import('../services/committee-replay/worker');
const retainedNoticeCoverage = JSON.parse(readFileSync('docs/evidence/2026-12-02/par-14-notices.json', 'utf8')).coverage;

beforeEach(() => runArchiveRefresh.mockReset().mockResolvedValue({ status: 'complete' }));

async function invoke(payload: unknown, instanceId = `committee-replay-${(payload as { scheduledTime: number }).scheduledTime}`) {
  const workflow = new CommitteeReplay({ env: { ARCHIVE: {}, RUNTIME: {} } } as never);
  return workflow.run({ payload, instanceId } as never, {} as never);
}

it('routes legacy and notices requests through isolated archive configurations', async () => {
  const scheduledTime = 1796221800000;
  await invoke({ scheduledTime });
  const legacy = runArchiveRefresh.mock.calls[0]?.[4];
  expect(runArchiveRefresh.mock.calls[0]?.[3]).toEqual({ scheduledTime });
  expect(legacy).toMatchObject({
    base: 'weekly/committee-replay', label: 'committee archive replay', maxPolls: 1080,
  });
  expect(legacy?.id({ scheduledTime })).toBe(`committee-replay-${scheduledTime}`);
  const legacyState = {
    key: `weekly/committee-replay/manifests/${'a'.repeat(64)}.json`, sha256: 'a'.repeat(64), bytes: 120,
  };
  const legacyPointer = {
    scheduledTime, instanceId: `committee-replay-${scheduledTime}`,
    receiptKey: `weekly/committee-replay/runs/committee-replay-${scheduledTime}.json`,
    status: 'complete', state: legacyState,
  };
  expect(legacy?.schema.parse(legacyPointer)).toEqual({ scheduledTime });
  expect(legacy?.report.parse({
    scope: 'offline-replay', phase: 'complete', complete: true, originalsVerified: 1,
    publicationParts: { pages: 1, restored: [] },
    materialization: { materialized: true, sourceEquivalent: true }, servingTestsPassed: 1,
    servingState: legacyState,
  })).toBeDefined();

  await invoke({ scheduledTime, acquireNotices: true, noticesMaxCommittees: 2 });
  expect(runArchiveRefresh.mock.calls[1]?.[3]).toEqual({ scheduledTime, acquireNotices: true, noticesMaxCommittees: 2 });
  const notices = runArchiveRefresh.mock.calls[1]?.[4];
  expect(notices).toMatchObject({
    base: 'weekly/committee-replay-notices', label: 'committee notices preflight', maxPolls: 120,
    verifyReportWorkspace: true, coldStart: true,
  });
  expect(notices?.id({ scheduledTime, acquireNotices: true, noticesMaxCommittees: 2 }))
    .toBe(`committee-replay-${scheduledTime}`);
  const noticesState = {
    key: `weekly/committee-replay-notices/manifests/${'b'.repeat(64)}.json`, sha256: 'b'.repeat(64), bytes: 456,
  };
  const noticesPointer = {
    scheduledTime, acquireNotices: true, noticesMaxCommittees: 2,
    instanceId: `committee-replay-${scheduledTime}`,
    receiptKey: `weekly/committee-replay-notices/runs/committee-replay-${scheduledTime}.json`,
    status: 'complete', state: noticesState,
  };
  expect(notices?.schema.parse(noticesPointer)).toMatchObject({ scheduledTime, acquireNotices: true, noticesMaxCommittees: 2 });
  const noticesReport = {
    scheduledTime, scope: 'notices-preflight', phase: 'complete', complete: true,
    notices: {
      noticesOccurrence: `committee-notices-${scheduledTime}`,
      noticesVerification: {
        collection: 'committee-notices', manifestSha256: 'c'.repeat(64), sourcesVerified: 9,
        coverage: retainedNoticeCoverage,
      },
      noticesArchive: noticesState, noticesScope: 'house-joint-meeting-notices', noticesPaired: 105,
      noticesPerLanguage: { en: 105, fr: 105 },
    },
    workspace: noticesState,
  };
  expect(notices?.report.parse(noticesReport)).toBeDefined();
  expect(() => notices?.report.parse({ ...noticesReport, scheduledTime: scheduledTime + 1 })).toThrow();
  expect(() => notices?.report.parse({
    ...noticesReport, workspace: { ...noticesState, key: `weekly/committee-replay/manifests/${'b'.repeat(64)}.json` },
  })).toThrow();
  expect(() => notices?.report.parse({
    ...noticesReport, workspace: { ...noticesState, sha256: 'd'.repeat(64) },
  })).toThrow();
  expect(archiveGateway).toHaveBeenCalledWith(['weekly/committee-replay', 'weekly/committee-replay-notices']);
  await expect(invoke({ scheduledTime }, 'committee-replay-1')).rejects.toThrow('Unexpected committee replay occurrence.');
});

it('rejects unbounded notices requests and all extra payload fields', async () => {
  const scheduledTime = 1796221800000;
  for (const payload of [
    { scheduledTime, acquireNotices: true },
    { scheduledTime, acquireNotices: true, noticesMaxCommittees: 3 },
    { scheduledTime, noticesMaxCommittees: 2 },
    { scheduledTime, unexpected: true },
  ]) {
    await expect(invoke(payload)).rejects.toThrow();
  }
  expect(runArchiveRefresh).not.toHaveBeenCalled();
});
