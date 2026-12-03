import { z } from 'zod';
import { scheduledCollections } from '../../services/publications/collections.generated';
import { monitoredStagingPublications, type AdminObservedRun, type AdminOccurrenceObservation, type AdminOverviewOptions } from './monitoring';

type Observe = NonNullable<AdminOverviewOptions['observeOccurrence']>;
type Send = (url: string, init: RequestInit) => Promise<Response>;

const workflow = 'civicsignal-stage-publications';
const dailyCron = '30 14 * * *';
const monitoredCollections = new Set<string>(monitoredStagingPublications.map(source => source.collection));
const deadlineMs = 3_000;
const responseLimit = 64 * 1024;
const propagationMs = 15 * 60_000;
const absenceGraceMs = 60 * 60_000;

const timestamp = z.iso.datetime({ offset: true });
const epoch = z.number().int().positive().lt(4102444800000);
const calendarResult = z.object({ success: z.literal(true), result: z.object({
  schedules: z.array(z.object({ cron: z.string(), created_on: z.unknown().optional(), modified_on: z.unknown().optional() })).max(128),
}) });
const instanceResult = z.object({ success: z.literal(true), result: z.object({
  params: z.object({ collection: z.string(), scheduledTime: epoch }),
  queued: timestamp,
  end: timestamp.nullable().optional(),
  status: z.enum(['queued', 'running', 'paused', 'errored', 'terminated', 'complete', 'waitingForPause', 'waiting', 'rollingBack']),
  trigger: z.object({ source: z.string() }),
}) });
const missingResult = z.object({ success: z.literal(false), errors: z.tuple([
  z.object({ code: z.literal(10400), message: z.literal('workflows.api.error.instance.not_found') }),
]) });

type ExactRead = { state: 'found'; run: AdminObservedRun } | { state: 'missing' | 'unknown' };
type Instance = z.infer<typeof instanceResult>['result'];

const instanceId = (collection: string, scheduledTime: number) => `publication-${collection}-${scheduledTime}`;

async function boundedJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(responseLimit);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > bytes.byteLength) return null;
      bytes.set(value, length);
      length += value.byteLength;
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes.subarray(0, length)));
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function metadataReader(accountId: string, token: string, send: Send) {
  const base = `https://api.cloudflare.com/client/v4/accounts/${accountId}`;
  return async (path: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deadlineMs);
    try {
      const init: RequestInit & { credentials: 'omit' } = {
        method: 'GET', credentials: 'omit', redirect: 'manual', signal: controller.signal,
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Cache-Control': 'no-cache, no-store' },
      };
      const response = await send(`${base}${path}`, init);
      if (response.status !== 200 && response.status !== 404) return null;
      return { status: response.status, body: await boundedJson(response) };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  };
}

type ReadMetadata = ReturnType<typeof metadataReader>;

async function readDailyCalendar(read: ReadMetadata) {
  const response = await read(`/workers/scripts/${workflow}/schedules`);
  if (response?.status !== 200) return null;
  const { data } = calendarResult.safeParse(response.body);
  const daily = data?.result.schedules.filter(schedule => schedule.cron === dailyCron);
  if (daily?.length !== 1) return null;
  const created = timestamp.safeParse(daily[0].created_on).data;
  const modified = timestamp.safeParse(daily[0].modified_on).data;
  return created && modified ? Math.max(Date.parse(created), Date.parse(modified)) : null;
}

function admittedTime(now: number, deployedSince: number | null) {
  if (deployedSince === null) return null;
  const expected = new Date(now);
  expected.setUTCHours(14, 30, 0, 0);
  if (expected.getTime() > now) expected.setUTCDate(expected.getUTCDate() - 1);
  const due = expected.getTime();
  // The deployed calendar must have been stable before the expected UTC minute.
  return deployedSince <= due - propagationMs ? due : null;
}

function instanceState(status: Instance['status']): AdminObservedRun['state'] {
  if (status === 'complete') return 'complete';
  if (status === 'errored' || status === 'terminated') return 'failed';
  return 'running';
}

function normalizeInstance(
  instance: Instance, collection: string, scheduledTime: number, now: number,
): AdminObservedRun | null {
  if (instance.params.collection !== collection || instance.params.scheduledTime !== scheduledTime) return null;
  const queued = Date.parse(instance.queued);
  if (queued < scheduledTime || queued > now) return null;
  const state = instanceState(instance.status);
  const end = instance.end ? Date.parse(instance.end) : NaN;
  if (state !== 'running' && !(end >= queued && end <= now)) return null;
  const source = instance.trigger.source;
  return {
    instanceId: instanceId(collection, scheduledTime), scheduledTime, state,
    trigger: source === 'binding' || source === 'api' ? source : 'unknown',
    finishedAt: state === 'running' ? null : new Date(end).toISOString(),
  };
}

async function readExact(read: ReadMetadata, collection: string, scheduledTime: number, now: number): Promise<ExactRead> {
  const id = instanceId(collection, scheduledTime);
  const response = await read(`/workflows/${workflow}/instances/${id}?simple=true`);
  // The run ledger treats only this instance-specific error as definitive. A 404 for the Workflow itself is unknown.
  if (response?.status === 404 && missingResult.safeParse(response.body).success) return { state: 'missing' };
  if (response?.status !== 200) return { state: 'unknown' };
  const { data } = instanceResult.safeParse(response.body);
  const run = data && normalizeInstance(data.result, collection, scheduledTime, now);
  return run ? { state: 'found', run } : { state: 'unknown' };
}

function scheduleEvidence(
  exact: ExactRead | null, collection: string, expectedAt: number | null, now: number,
): AdminOccurrenceObservation['schedule'] {
  if (expectedAt === null || !exact) return null;
  if (exact.state === 'found') return { state: 'found', expectedAt, run: exact.run };
  if (exact.state !== 'missing' || now < expectedAt + absenceGraceMs) return null;
  return { state: 'missing', expectedAt, instanceId: instanceId(collection, expectedAt) };
}

export function createStagingPublicationObserver({ accountId, token, send = fetch }: {
  accountId?: string;
  token?: string;
  send?: Send;
}): Observe | undefined {
  if (!accountId || !/^[a-f0-9]{32}$/u.test(accountId) || !token || !/^[!-~]{1,256}$/u.test(token)) return undefined;
  const read = metadataReader(accountId, token, send);
  let calendar: ReturnType<typeof readDailyCalendar> | undefined;

  return async ({ collection, environment, checkedAt, retainedAttempt }) => {
    const now = Date.parse(checkedAt);
    if (environment !== 'staging' || !Number.isFinite(now) || !monitoredCollections.has(collection)
      || !scheduledCollections[dailyCron].some(entry => entry === collection)) return null;

    // Monitored rows share one calendar read. The archive pointer may be a newer manual run.
    const retainedAt = retainedAttempt && epoch.safeParse(retainedAttempt.scheduledTime).success
      && retainedAttempt.scheduledTime <= now
      && retainedAttempt.instanceId === instanceId(collection, retainedAttempt.scheduledTime) ? retainedAttempt.scheduledTime : null;
    const retained = retainedAt === null ? null : readExact(read, collection, retainedAt, now);
    const expectedAt = admittedTime(now, await (calendar ??= readDailyCalendar(read)));
    const occurrence = expectedAt === retainedAt ? retained : expectedAt === null ? null : readExact(read, collection, expectedAt, now);
    const [attempt, expected] = await Promise.all([retained, occurrence]);
    return {
      attempt: attempt?.state === 'found' ? attempt.run : null,
      schedule: scheduleEvidence(expected, collection, expectedAt, now),
    };
  };
}
