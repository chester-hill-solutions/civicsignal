import { z } from 'zod';
import {
  defaultRuntimeSettingValue,
  KNOWN_SOURCE_LANE_IDS,
  type KnownSourceLaneId,
} from '../../../src/admin/settings';
import { createRuntimeSettings, RuntimeSettingsError } from '../../../src/admin/settings.server';
import { readDailyRefresh } from '../../../src/admin/daily-refresh';
import { readAdminOverview } from '../../../src/admin/monitoring';
import {
  projectSourceLaneExpectation,
  registryCadenceMinutes,
  type SourceLaneExpectationProjection,
  type SourceLaneRegistrySchedule,
} from '../../../src/admin/monitoring-health';
import { createStagingPublicationObserver } from '../../../src/admin/occurrence-observer';
import { SourceHeadError, type SourceHeadErrorCode, type SourceHeadSend } from '../../../src/ingest/source-head';
import { jobFiles } from '../../pipeline-control/jobs/index.generated';
import { jobCrons, loadRegistry, type JobFile } from '../../pipeline-control/registry';
import { readStatutesSourceHead } from './admin-source-head.server';
import { apiOrigin } from './api-docs-content';
import type { AppEnv } from './env.server';

const manifest = z.object({ coverage: z.array(z.looseObject({ corpusId: z.string() })) });
const statuteCoverage = z.object({
  revision: z.string().regex(/^[a-f0-9]{7,64}$/u), rowCount: z.number().int().nonnegative(),
  asOf: z.iso.date(), lastRunAt: z.iso.datetime({ offset: true }),
});

export const manifestUrl = `${apiOrigin}/.well-known/civicsignal.json`;
const sourceCacheMs = 60_000;
const fullRevision = /^[a-f0-9]{40}$/u;

interface SourceObservation {
  revision: string;
  observedAt: string;
}

export interface ServingFreshness {
  status: 'current' | 'stale' | 'unknown';
  reason: 'head-matches' | 'head-differs' | 'incomplete-serving-revision' | SourceHeadErrorCode;
  checkedAt: string;
  source: SourceObservation | null;
}

export type ServingSnapshot = z.infer<typeof statuteCoverage> & {
  observedAt: string;
  freshness: ServingFreshness;
};

interface ReadOptions {
  /** Alternate transports are used for local verification and bypass the Worker cache. */
  send?: SourceHeadSend;
  now?: () => Date;
}

let cachedSource: SourceObservation | undefined;

async function readPublishedCorpus(api: Pick<Fetcher, 'fetch'>) {
  try {
    const response = await api.fetch(new Request(manifestUrl, {
      headers: { Accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(3000),
    }));
    if (response.status !== 200) return null;
    const parsed = manifest.safeParse(await response.json());
    if (!parsed.success) return null;
    const statutes = parsed.data.coverage.filter(row => row.corpusId === 'statutes-canada');
    if (statutes.length !== 1) return null;
    const coverage = statuteCoverage.safeParse(statutes[0]);
    return coverage.success ? coverage.data : null;
  } catch {
    return null;
  }
}

async function readSourceObservation(now: () => Date, send?: SourceHeadSend): Promise<SourceObservation> {
  if (!send && cachedSource) {
    const age = now().getTime() - Date.parse(cachedSource.observedAt);
    if (age >= 0 && age < sourceCacheMs) return cachedSource;
  }
  const revision = await readStatutesSourceHead(send);
  const observation = { revision, observedAt: now().toISOString() };
  if (!send) cachedSource = observation;
  return observation;
}

async function compareWithSource(revision: string, now: () => Date, send?: SourceHeadSend): Promise<ServingFreshness> {
  try {
    const source = await readSourceObservation(now, send);
    const checkedAt = now().toISOString();
    if (!fullRevision.test(revision)) return { status: 'unknown', reason: 'incomplete-serving-revision', checkedAt, source };
    return revision === source.revision
      ? { status: 'current', reason: 'head-matches', checkedAt, source }
      : { status: 'stale', reason: 'head-differs', checkedAt, source };
  } catch (error) {
    return { status: 'unknown', reason: error instanceof SourceHeadError ? error.code : 'transport', checkedAt: now().toISOString(), source: null };
  }
}

export async function readServingSnapshot(api?: Pick<Fetcher, 'fetch'>, { now = () => new Date(), send }: ReadOptions = {}): Promise<ServingSnapshot | null> {
  const publication = api ? await readPublishedCorpus(api) : null;
  if (!publication) return null;
  const observedAt = now().toISOString();
  return { ...publication, observedAt, freshness: await compareWithSource(publication.revision, now, send) };
}

function registrySchedule(job: JobFile, jobs: readonly JobFile[]): SourceLaneRegistrySchedule {
  const crons = jobCrons(job);
  const starts = job.starts;
  const coordinator = starts.kind === 'coordinator'
    ? jobs.find(candidate => candidate.target.service === starts.coordinator && candidate.starts.kind === 'cron')
    : undefined;
  const timezone = job.starts.kind === 'cron' ? job.starts.timezone
    : coordinator?.starts.kind === 'cron' ? coordinator.starts.timezone : null;
  return {
    jobId: job.id,
    kind: job.starts.kind,
    crons,
    timezone,
    graceMinutes: job.expectedWindow.graceMinutes,
    cadenceMinutes: registryCadenceMinutes(crons),
  };
}

const unknownRegistrySchedule = (jobId: string): SourceLaneRegistrySchedule => ({
  jobId, kind: 'unknown', crons: [], timezone: null, graceMinutes: null, cadenceMinutes: null,
});

/** Read the typed source-lane document for each exact registered job ID. No env seed or write path. */
export async function readSourceLaneExpectations(database?: D1Database): Promise<SourceLaneExpectationProjection[]> {
  const jobs = loadRegistry(jobFiles).jobs;
  const jobsById = new Map(jobs.map(job => [job.id, job]));
  const knownIds = new Set<string>(KNOWN_SOURCE_LANE_IDS);
  const settings = database ? createRuntimeSettings(database) : null;
  return Promise.all(KNOWN_SOURCE_LANE_IDS.map(async laneId => {
    const identity = {
      group: 'source-lane' as const,
      scope: { type: 'platform' as const },
      key: laneId as KnownSourceLaneId,
    };
    const job = jobsById.get(laneId);
    const registry = job ? registrySchedule(job, jobs) : unknownRegistrySchedule(laneId);
    if (!knownIds.has(laneId) || !job) {
      return projectSourceLaneExpectation({ jobId: laneId, setting: { state: 'unmapped' }, registry });
    }
    if (!settings) {
      return projectSourceLaneExpectation({ jobId: laneId, setting: { state: 'unavailable' }, registry });
    }
    try {
      const document = await settings.getDocument(identity, { seed: defaultRuntimeSettingValue(identity) });
      return projectSourceLaneExpectation({
        jobId: laneId,
        setting: { state: document.persisted ? 'persisted' : 'seeded', persisted: document.persisted, value: document.value },
        registry,
      });
    } catch (error) {
      const state = error instanceof RuntimeSettingsError && error.code === 'invalid' ? 'invalid' : 'unavailable';
      return projectSourceLaneExpectation({ jobId: laneId, setting: { state }, registry });
    }
  }));
}

export async function readAdminData(env: AppEnv) {
  const now = new Date();
  const [overview, serving, daily, sourceLaneExpectations] = await Promise.all([
    readAdminOverview({ now, archive: env.STAGING_PUBLICATIONS, observeOccurrence: createStagingPublicationObserver({
      accountId: env.STAGING_PUBLICATIONS_ACCOUNT_ID, token: env.STAGING_PUBLICATIONS_METADATA_TOKEN,
    }) }), readServingSnapshot(env.CIVICSIGNAL_API),
    readDailyRefresh(env.STAGING_DAILY_REPORTS, env.STAGING_CONSULTATION_REPORTS, now),
    readSourceLaneExpectations(env.APP_AUTH_DB),
  ]);
  return { overview: { ...overview, sourceLaneExpectations }, serving, daily };
}
