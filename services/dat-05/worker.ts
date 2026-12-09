/**
 * DAT-05 - the hosted HYDAT bulk lane.
 *
 * A weekly probe of the publisher directory retains a changed dated release as
 * content-addressed chunks in R2 (latest two), ingests its station table and a
 * per-station, per-series, per-year rowid index into D1, and serves a station
 * lookup plus a year-scoped daily series from the retained HYDAT itself.
 */
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { latestRelease } from './hydat';
import { activate, probe, pruneReleaseChunks, readRelease, retain, scanSeries, scanStations,
  type IngestSummary, type ZipPruneResult } from './release';
import { activeDataset, dailySeries, stationLookup } from './serving';
import type { Series } from './hydat';

interface RefreshParams { scheduledTime: number; force?: boolean }

interface Env {
  ARCHIVE: R2Bucket;
  DB: D1Database;
  REFRESH: Workflow<RefreshParams>;
}

const occurrence = (scheduledTime: number) => `dat-05-${scheduledTime}`;
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: {
  'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' } });
const STATION = /^[0-9A-Z]{2}[0-9A-Z]{2}[0-9A-Z]{3}$/;
const SERIES_NAMES = ['flow', 'level'] as const;

export class Dat05Refresh extends WorkflowEntrypoint<Env, RefreshParams> {
  async run(event: WorkflowEvent<RefreshParams>, step: WorkflowStep) {
    const { scheduledTime, force } = event.payload;
    if (!Number.isSafeInteger(scheduledTime) || event.instanceId !== occurrence(scheduledTime)) {
      throw new Error('Expected a DAT-05 instance keyed by its calendar occurrence.');
    }
    const observedAt = new Date(scheduledTime).toISOString();
    const probed = await step.do('probe the publisher HYDAT directory', async () =>
      ({ ...await probe(this.env.ARCHIVE, fetch, latestRelease), forced: force === true }));
    let retained: Awaited<ReturnType<typeof retain>> | null = null;
    const ingested: { stations?: IngestSummary; flow?: IngestSummary; level?: IngestSummary } = {};
    let activated: Awaited<ReturnType<typeof activate>> | null = null;
    let zipPruned: ZipPruneResult | null = null;
    let served: unknown = null;
    if (probed.changed || force) {
      retained = await step.do('retain the dated HYDAT release', { timeout: '30 minutes',
        retries: { limit: 1, delay: '30 seconds' } }, async () => retain(this.env.ARCHIVE, {
        releaseId: probed.releaseId, url: probed.url, fetchImpl: fetch, now: () => new Date().toISOString(),
      }));
      const release = await step.do('read the retained release manifest', () => readRelease(this.env.ARCHIVE, probed.releaseId));
      ingested.stations = await step.do('ingest the station table', { timeout: '20 minutes',
        retries: { limit: 1, delay: '30 seconds' } }, () => scanStations(this.env.DB, this.env.ARCHIVE, release));
      for (const series of SERIES_NAMES) {
        const summary = await step.do(`index the daily ${series} series`, { timeout: '30 minutes',
          retries: { limit: 1, delay: '30 seconds' } }, () => scanSeries(this.env.DB, this.env.ARCHIVE, release, series));
        ingested[series] = summary;
      }
      const stations = ingested.stations;
      if (!stations) throw new Error('The station table was not ingested.');
      activated = await step.do('activate the ingested revision', async () => activate(this.env.DB, release,
        stations, () => new Date().toISOString()));
      // The member is verified by replay before the zip chunks are reclaimed;
      // activation already happened, so the retained release is never the only copy.
      zipPruned = await step.do('reclaim the superseded zip chunks', { timeout: '30 minutes',
        retries: { limit: 1, delay: '30 seconds' } },
        () => pruneReleaseChunks(this.env.ARCHIVE, probed.releaseId, () => new Date().toISOString()));
      served = await step.do('verify the serving queries', async () => {
        const station = await this.sampleStation();
        const lookup = await stationLookup(this.env.DB, station);
        const flowYear = lookup?.series.flow?.lastYear ?? lookup?.series.level?.lastYear;
        if (!lookup || !flowYear) throw new Error('The activated dataset serves no series for its sample station.');
        const series = lookup.series.flow ? 'flow' as const : 'level' as const;
        const daily = await dailySeries(this.env.DB, this.env.ARCHIVE, { station, series, year: flowYear });
        if (!daily || !daily.days.length) throw new Error('The year-scoped daily query returned nothing.');
        return {
          station: { query: station, result: lookup },
          daily: { query: { station, series, year: flowYear },
            result: { days: daily.days.length, first: daily.days[0], last: daily.days.at(-1) } },
        };
      });
    }
    const receiptKey = `dat-05/runs/${event.instanceId}.json`;
    const receipt = await step.do('retain the occurrence receipt', async () => {
      const body = JSON.stringify({ schemaVersion: 1, instanceId: event.instanceId, observedAt, probed,
        retained, ingested, activated, zipPruned, served });
      const saved = await this.env.ARCHIVE.put(receiptKey, body, { onlyIf: { etagDoesNotMatch: '*' },
        httpMetadata: { contentType: 'application/json' } });
      if (!saved && await (await this.env.ARCHIVE.get(receiptKey))?.text() !== body) {
        throw new Error('A different receipt already exists for this occurrence.');
      }
      return { key: receiptKey, changed: probed.changed };
    });
    return { receiptKey: receipt.key, releaseId: probed.releaseId, changed: probed.changed || Boolean(force),
      revision: activated?.revision ?? null };
  }

  private async sampleStation(): Promise<string> {
    const preferred = '05JA004';
    const row = await this.env.DB.prepare(`SELECT station FROM dat05_stations
      WHERE revision = (SELECT revision FROM dat05_datasets WHERE active = 1)
      ORDER BY CASE WHEN station = ? THEN 0 ELSE 1 END, station LIMIT 1`).bind(preferred).first<{ station: string }>();
    if (!row) throw new Error('The activated dataset has no station.');
    return row.station;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
    if (url.pathname === '/health') return json({ ok: true });
    if (url.pathname === '/releases') {
      const releases = await env.DB.prepare(`SELECT r.release_id, r.release_date, r.stations, r.internal_release,
          r.retained_at, d.revision, d.active FROM dat05_releases r LEFT JOIN dat05_datasets d ON d.release_id = r.release_id
        ORDER BY r.release_id DESC`).all();
      return json({ active: await activeDataset(env.DB), releases: releases.results });
    }
    const daily = /^\/stations\/([^/]+)\/daily$/.exec(url.pathname);
    if (daily) {
      const station = daily[1] ?? '';
      if (!STATION.test(station)) return json({ error: 'invalid station' }, 400);
      const series = url.searchParams.get('series') ?? '';
      const year = Number(url.searchParams.get('year'));
      if (!SERIES_NAMES.includes(series as typeof SERIES_NAMES[number])) return json({ error: 'series must be flow or level' }, 400);
      if (!Number.isInteger(year) || year < 1800 || year > 2100) return json({ error: 'year must be an integer between 1800 and 2100' }, 400);
      const result = await dailySeries(env.DB, env.ARCHIVE, { station, series: series as Series, year });
      return result ? json(result) : json({ error: 'unknown station' }, 404);
    }
    const lookup = /^\/stations\/([^/]+)$/.exec(url.pathname);
    if (lookup) {
      const station = lookup[1] ?? '';
      if (!STATION.test(station)) return json({ error: 'invalid station' }, 400);
      const result = await stationLookup(env.DB, station);
      return result ? json(result) : json({ error: 'unknown station' }, 404);
    }
    return json({ error: 'not found' }, 404);
  },

  async scheduled(event: ScheduledController, env: Env): Promise<void> {
    const scheduledTime = Math.floor(event.scheduledTime / 60_000) * 60_000;
    const id = occurrence(scheduledTime);
    try {
      await env.REFRESH.create({ id, params: { scheduledTime } });
    } catch (error) {
      const { status } = await (await env.REFRESH.get(id)).status();
      if (!['queued', 'running', 'waiting', 'complete'].includes(status)) throw error;
    }
  },
};
