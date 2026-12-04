import { z } from 'zod';
import { refSchema } from '../../services/federal-register/inventory';
import { textSha256 } from '../corpora/text-store';
import { hasPublicationOccurrenceMetadata, monitoredStagingPublications, publicationCadence } from './publication-monitoring';

type Environment = 'staging' | 'production';
type AttemptStatus = 'complete' | 'degraded' | 'failed' | 'running' | 'unknown';

export interface AdminAttempt {
  instanceId: string | null;
  occurredAt: string;
  finishedAt: string | null;
  observedAt: string | null;
  status: AttemptStatus;
  trigger: 'scheduled' | 'manual' | 'unknown';
  detail: string | null;
  recordCount: number | null;
  sourceCount: number | null;
}

export interface AdminPublicationScope {
  collection: string;
  latestAttempt: AdminAttempt | null;
  lastVerifiedArchive: AdminPipeline['lastVerifiedArchive'];
  readError?: boolean;
}

export interface AdminPipeline {
  id: string;
  name: string;
  environment: Environment;
  health: 'healthy' | Exclude<AttemptStatus, 'complete'>;
  latestAttempt: AdminAttempt | null;
  lastVerifiedArchive: {
    instanceId: string | null;
    occurredAt: string;
    observedAt: string | null;
    recordCount: number | null;
    sourceCount: number | null;
    version: string | null;
  } | null;
  publicationScopes?: AdminPublicationScope[];
  serving: { status: 'available' | 'unverified'; version: string | null; asOf: string | null; recordCount: number | null };
  schedule: { cadence: string; state: 'verified' | 'missing' | 'unknown'; expectedAt: string | null };
}

export interface AdminOverview {
  mode: 'live' | 'preview';
  checkedAt: string;
  pipelines: AdminPipeline[];
}

export interface AdminArchiveReader {
  get(key: string): Promise<Pick<R2ObjectBody, 'size' | 'arrayBuffer'> | null>;
}

export interface AdminObservedRun {
  instanceId: string;
  scheduledTime: number;
  trigger: 'binding' | 'api' | 'unknown';
  state: 'complete' | 'failed' | 'running' | 'unknown';
  finishedAt?: string | null;
}

export interface AdminOccurrenceObservation {
  attempt?: AdminObservedRun | null;
  schedule?: (
    | { state: 'found'; expectedAt: number; run: AdminObservedRun }
    // Use missing only after the grace window and an authoritative, exact not-found result.
    | { state: 'missing'; expectedAt: number; instanceId: string }
  ) | null;
}

export interface AdminOverviewOptions {
  archive?: AdminArchiveReader;
  now?: Date;
  // The observer admits expected occurrences independently of the archive and checked-in cron.
  observeOccurrence?: (query: {
    collection: string;
    environment: 'staging';
    checkedAt: string;
    retainedAttempt: { instanceId: string; scheduledTime: number } | null;
  }) => Promise<AdminOccurrenceObservation | null>;
}

type Publication = typeof monitoredStagingPublications[number];

const epoch = z.number().int().positive().lt(4102444800000);
const timestamp = z.iso.datetime({ offset: true });
const pointerSchema = z.object({
  collection: z.string(), scheduledTime: epoch, instanceId: z.string(), receiptKey: z.string(),
  status: z.enum(['complete', 'degraded']), state: refSchema.optional(),
});
const receiptSchema = pointerSchema.extend({
  schemaVersion: z.literal(1), reason: z.string().max(2600).optional(), report: refSchema.optional(),
});
const reportSchema = z.object({
  collection: z.string(), scheduledTime: epoch, complete: z.boolean(), workspace: refSchema.optional(),
  observedAt: timestamp.optional(), records: z.number().int().nonnegative().optional(), sources: z.number().int().nonnegative().optional(),
});
type Pointer = z.infer<typeof pointerSchema>;
type Ref = z.infer<typeof refSchema>;

const baseKey = (collection: string) => `weekly/publication-${collection}`;
const occurrenceId = (collection: string, scheduledTime: number) => `publication-${collection}-${scheduledTime}`;
const iso = (time: number) => new Date(time).toISOString();

type JsonRead = { value: unknown; error: boolean };

async function readJson(archive: AdminArchiveReader | undefined, key: string, ref?: Ref): Promise<JsonRead> {
  try {
    const object = await archive?.get(key);
    if (!object) return { value: null, error: false };
    if (object.size > 1024 ** 2 || (ref && object.size !== ref.bytes)) return { value: null, error: true };
    const bytes = new Uint8Array(await object.arrayBuffer());
    if (bytes.length !== object.size || (ref && await textSha256(bytes) !== ref.sha256)) return { value: null, error: true };
    return { value: JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes)), error: false };
  } catch {
    return { value: null, error: true };
  }
}

function readPointer(value: unknown, collection: string, now: number): Pointer | null {
  const { data: pointer } = pointerSchema.safeParse(value);
  if (!pointer || pointer.collection !== collection || pointer.scheduledTime > now) return null;
  const base = baseKey(collection);
  if (pointer.instanceId !== occurrenceId(collection, pointer.scheduledTime)
    || pointer.receiptKey !== `${base}/runs/${pointer.instanceId}.json`) return null;
  const stateKey = pointer.state && `${base}/manifests/${pointer.state.sha256}.json`;
  const validState = pointer.status === 'complete' ? stateKey && pointer.state?.key === stateKey : !pointer.state;
  return validState ? pointer : null;
}

function sameRef(left?: Ref, right?: Ref) {
  return left?.key === right?.key && left?.sha256 === right?.sha256 && left?.bytes === right?.bytes;
}

async function readSnapshot(archive: AdminArchiveReader | undefined, pointer: Pointer | null) {
  if (!pointer) return { receipt: null, report: null, error: false };
  const receiptRead = await readJson(archive, pointer.receiptKey);
  const { data: receipt } = receiptSchema.safeParse(receiptRead.value);
  if (!receipt || receipt.instanceId !== pointer.instanceId || receipt.receiptKey !== pointer.receiptKey
    || receipt.collection !== pointer.collection || receipt.scheduledTime !== pointer.scheduledTime
    || receipt.status !== pointer.status || !sameRef(receipt.state, pointer.state)) {
    return { receipt: null, report: null, error: true };
  }

  const ref = receipt.report;
  if (!ref || ref.key !== `${baseKey(pointer.collection)}/reports/${ref.sha256}.json`) {
    return { receipt, report: null, error: true };
  }
  const reportRead = await readJson(archive, ref.key, ref);
  const { data: report } = reportSchema.safeParse(reportRead.value);
  const matched = report && report.collection === pointer.collection && report.scheduledTime === pointer.scheduledTime
    && report.complete === (receipt.status === 'complete') && (!report.complete || sameRef(report.workspace, receipt.state));
  return { receipt, report: matched ? report : null, error: reportRead.error || !matched };
}

function degradedDetail(reason: string | undefined): string {
  if (reason && /certificate verify failed|certificate verification|unable to get local issuer certificate/i.test(reason)) {
    return 'Publisher certificate verification failed.';
  }
  if (reason && /timed?\s*out|timeout|exceeded the observation window/i.test(reason)) {
    return 'Refresh timed out.';
  }
  return 'The refresh did not produce a verified archive.';
}

function validRun(run: AdminObservedRun | null | undefined, collection: string, now: number): run is AdminObservedRun {
  return !!run && epoch.safeParse(run.scheduledTime).success && run.scheduledTime <= now
    && run.instanceId === occurrenceId(collection, run.scheduledTime);
}

function latestValidRun(collection: string, now: number, attempts: (AdminObservedRun | null | undefined)[]): AdminObservedRun | undefined {
  return attempts.filter(run => validRun(run, collection, now)).sort((a, b) => b.scheduledTime - a.scheduledTime)[0];
}

function observeSchedule(observation: AdminOccurrenceObservation['schedule'], collection: string, now: number): AdminPipeline['schedule'] {
  const cadence = publicationCadence(collection);
  if (!observation || !epoch.safeParse(observation.expectedAt).success || observation.expectedAt > now) {
    return { cadence, state: 'unknown', expectedAt: null };
  }
  const expectedAt = iso(observation.expectedAt);
  if (observation.state === 'missing' && observation.instanceId === occurrenceId(collection, observation.expectedAt)) {
    return { cadence, state: 'missing', expectedAt };
  }
  if (observation.state === 'found' && validRun(observation.run, collection, now)
    && observation.run.scheduledTime === observation.expectedAt && observation.run.trigger === 'binding') {
    return { cadence, state: 'verified', expectedAt };
  }
  return { cadence, state: 'unknown', expectedAt };
}

function validTimestamp(value: string | null | undefined, started: number, now: number) {
  const parsed = timestamp.safeParse(value).data;
  if (!parsed) return null;
  const millis = Date.parse(parsed);
  return millis >= started && millis <= now ? iso(millis) : null;
}

function sourceObservation(report: z.infer<typeof reportSchema> | null | undefined, started: number, now: number) {
  return {
    observedAt: validTimestamp(report?.observedAt, started, now),
    recordCount: report?.records ?? null,
    sourceCount: report?.sources ?? null,
  };
}

function attemptTrigger(observed: AdminObservedRun | undefined, schedule: AdminPipeline['schedule'], occurredAt: string) {
  if (observed?.trigger === 'api') return 'manual';
  return observed?.trigger === 'binding' && schedule.state === 'verified' && schedule.expectedAt === occurredAt
    ? 'scheduled' : 'unknown';
}

function attemptDetail(status: AttemptStatus, reason: string | undefined, hasReport: boolean) {
  switch (status) {
    case 'degraded': return degradedDetail(reason);
    case 'unknown': return 'A verified run receipt is unavailable.';
    case 'failed': return 'The workflow did not complete.';
    case 'complete': return hasReport ? null : 'Source observation details could not be read.';
    default: return null;
  }
}

type PublicationSnapshot = Awaited<ReturnType<typeof readSnapshot>>;

function summarizeAttempt(
  run: { instanceId: string; scheduledTime: number }, snapshot: PublicationSnapshot | null,
  observed: AdminObservedRun | undefined, schedule: AdminPipeline['schedule'], now: number,
): AdminAttempt {
  const state = observed?.state;
  const status = state === 'failed' || state === 'running' ? state : snapshot?.receipt?.status ?? 'unknown';
  const occurredAt = iso(run.scheduledTime);
  return {
    instanceId: run.instanceId,
    occurredAt,
    finishedAt: validTimestamp(observed?.finishedAt, run.scheduledTime, now),
    status,
    trigger: attemptTrigger(observed, schedule, occurredAt),
    detail: attemptDetail(status, snapshot?.receipt?.reason, Boolean(snapshot?.report)),
    ...sourceObservation(snapshot?.report, run.scheduledTime, now),
  };
}

function normalizeAttempt(
  pointer: Pointer | null, snapshot: PublicationSnapshot,
  provider: AdminObservedRun | undefined, schedule: AdminPipeline['schedule'], now: number,
): AdminAttempt | null {
  const retained = pointer && (!provider || pointer.scheduledTime >= provider.scheduledTime) ? pointer : null;
  const run = retained ?? provider;
  if (!run) return null;
  const observed = provider?.instanceId === run.instanceId ? provider : undefined;
  return summarizeAttempt(run, retained ? snapshot : null, observed, schedule, now);
}

async function readPointers(collection: string, archive: AdminArchiveReader | undefined, now: number) {
  const base = baseKey(collection);
  const [attemptRead, completeRead] = await Promise.all([
    readJson(archive, `${base}/latest-attempt.json`), readJson(archive, `${base}/latest-complete.json`),
  ]);
  let attempt = readPointer(attemptRead.value, collection, now);
  const completePointer = readPointer(completeRead.value, collection, now);
  const complete = completePointer?.status === 'complete' ? completePointer : null;
  // A successful refresh advances the complete pointer first, so it can be newer than the attempt pointer.
  if (attempt && complete && complete.scheduledTime > attempt.scheduledTime) attempt = complete;
  return { attempt, complete, error: attemptRead.error || completeRead.error };
}

function describeArchive(complete: Pointer | null, snapshot: PublicationSnapshot, now: number): AdminPipeline['lastVerifiedArchive'] {
  if (!complete || !snapshot?.report) return null;
  const observation = sourceObservation(snapshot.report, complete.scheduledTime, now);
  if (!observation.observedAt || observation.recordCount === null || !observation.sourceCount) return null;
  return {
    instanceId: complete.instanceId,
    occurredAt: iso(complete.scheduledTime),
    ...observation,
    version: complete.state?.sha256 ?? null,
  };
}

async function readCollection(
  collection: string, { archive, observeOccurrence }: AdminOverviewOptions, now: number, observe: boolean,
): Promise<AdminPublicationScope & { schedule: AdminPipeline['schedule'] }> {
  const pointers = await readPointers(collection, archive, now);
  const { attempt, complete } = pointers;
  const attemptRead = readSnapshot(archive, attempt);
  const completeRead = complete && complete.instanceId === attempt?.instanceId && sameRef(complete.state, attempt.state)
    ? attemptRead : readSnapshot(archive, complete);
  const observationRead = observe && hasPublicationOccurrenceMetadata(collection)
    ? Promise.resolve().then(() => observeOccurrence?.({
      collection, environment: 'staging', checkedAt: iso(now),
      retainedAttempt: attempt && { instanceId: attempt.instanceId, scheduledTime: attempt.scheduledTime },
    })).catch(() => null) : null;
  const [attemptSnapshot, completeSnapshot, observation] = await Promise.all([attemptRead, completeRead, observationRead]);
  const schedule = observeSchedule(observation?.schedule, collection, now);
  const scheduledRun = observation?.schedule?.state === 'found' ? observation.schedule.run : null;
  const provider = latestValidRun(collection, now, [observation?.attempt, scheduledRun]);
  return {
    collection,
    latestAttempt: normalizeAttempt(attempt, attemptSnapshot, provider, schedule, now),
    lastVerifiedArchive: describeArchive(complete, completeSnapshot, now),
    schedule,
    readError: pointers.error || attemptSnapshot.error || completeSnapshot.error,
  };
}

function newestAttempt(scopes: readonly AdminPublicationScope[]) {
  return scopes.map(scope => scope.latestAttempt).filter((attempt): attempt is AdminAttempt => attempt !== null)
    .sort((left, right) => Date.parse(right.occurredAt) - Date.parse(left.occurredAt))[0] ?? null;
}

function newestArchive(scopes: readonly AdminPublicationScope[]) {
  return scopes.map(scope => scope.lastVerifiedArchive).filter((archive): archive is NonNullable<typeof archive> => archive !== null)
    .sort((left, right) => Date.parse(right.occurredAt) - Date.parse(left.occurredAt))[0] ?? null;
}

async function readPublication(
  { id, name, collections }: Publication, options: AdminOverviewOptions, now: number,
): Promise<AdminPipeline> {
  const scopes = await Promise.all(collections.map((collection, index) => readCollection(collection, options, now, index === 0)));
  const latestAttempt = newestAttempt(scopes);
  const outcome = latestAttempt?.status ?? 'unknown';
  return {
    id, name, environment: 'staging', health: outcome === 'complete' ? 'healthy' : outcome,
    latestAttempt,
    lastVerifiedArchive: newestArchive(scopes),
    publicationScopes: scopes.map(({ collection, latestAttempt, lastVerifiedArchive, readError }) => ({ collection, latestAttempt, lastVerifiedArchive, readError })),
    serving: { status: 'unverified', version: null, asOf: null, recordCount: null },
    schedule: scopes[0].schedule,
  };
}

export async function readAdminOverview(options: AdminOverviewOptions = {}): Promise<AdminOverview> {
  const now = (options.now ?? new Date()).getTime();
  const pipelines: AdminPipeline[] = [];
  // Bound concurrent reads, but keep the 77-family registry from serialising into dozens of rounds.
  const batchSize = 12;
  for (let index = 0; index < monitoredStagingPublications.length; index += batchSize) {
    const batch = monitoredStagingPublications.slice(index, index + batchSize);
    pipelines.push(...await Promise.all(batch.map(source => readPublication(source, options, now))));
  }
  return { mode: 'live', checkedAt: iso(now), pipelines };
}
