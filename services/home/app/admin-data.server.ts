import { z } from 'zod';
import { readDailyRefresh } from '../../../src/admin/daily-refresh';
import { readAdminOverview } from '../../../src/admin/monitoring';
import { createStagingPublicationObserver } from '../../../src/admin/occurrence-observer';
import { CORPUS_REPO } from '../../../src/ingest/source';
import { requestSourceHead, SourceHeadError, type SourceHeadErrorCode, type SourceHeadSend } from '../../../src/ingest/source-head';
import type { AppEnv } from './env.server';

const manifest = z.object({ coverage: z.array(z.looseObject({ corpusId: z.string() })) });
const statuteCoverage = z.object({
  revision: z.string().regex(/^[a-f0-9]{7,64}$/u), rowCount: z.number().int().nonnegative(),
  asOf: z.iso.date(), lastRunAt: z.iso.datetime({ offset: true }),
});

export const manifestUrl = 'https://api.civicsignal.chesterhillsolutions.ca/.well-known/civicsignal.json';
const sourceApi = `https://api.github.com/repos/${CORPUS_REPO}`;
const sourceTimeoutMs = 3_000;
const sourceCacheMs = 60_000;
const fullRevision = /^[a-f0-9]{40}$/u;

interface SourceObservation {
  revision: string;
  commitDate: string;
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
  const deadline = AbortSignal.timeout(sourceTimeoutMs);
  const request = send ?? fetch;
  try {
    const head = await requestSourceHead(sourceApi, 'main', {
      Accept: 'application/vnd.github+json', 'User-Agent': 'CivicSignal-admin-freshness', 'Cache-Control': 'no-cache',
    }, (url, init) => request(url, { ...init, signal: init.signal ? AbortSignal.any([deadline, init.signal]) : deadline }));
    const observation = { revision: head.commit, commitDate: head.date, observedAt: now().toISOString() };
    if (!send) cachedSource = observation;
    return observation;
  } catch (error) {
    if (deadline.aborted) throw new SourceHeadError('timeout');
    throw error;
  }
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

export async function readAdminData(env: AppEnv) {
  const now = new Date();
  const [overview, serving, daily] = await Promise.all([
    readAdminOverview({ now, archive: env.STAGING_PUBLICATIONS, observeOccurrence: createStagingPublicationObserver({
      accountId: env.STAGING_PUBLICATIONS_ACCOUNT_ID, token: env.STAGING_PUBLICATIONS_METADATA_TOKEN,
    }) }), readServingSnapshot(env.CIVICSIGNAL_API),
    readDailyRefresh(env.STAGING_DAILY_REPORTS, env.STAGING_CONSULTATION_REPORTS, now),
  ]);
  return { overview, serving, daily };
}
