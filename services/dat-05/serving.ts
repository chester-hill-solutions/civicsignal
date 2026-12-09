/**
 * Serving reads: the station table from D1, and a year-scoped daily series
 * from the retained HYDAT through the rowid range recorded at ingestion.
 */
import { checkManifest, chunkedSource, type ChunkedFile } from './archive';
import { DAYS, projectMonth, SERIES, type Series } from './hydat';
import { SqliteReader } from './sqlite';

export interface ActiveDataset {
  revision: string;
  releaseId: string;
  releaseDate: string;
  internalRelease: string;
  retainedAt: string;
  member: ChunkedFile;
  stations: number;
  firstYear: number | null;
  lastYear: number | null;
}

export async function activeDataset(db: D1Database): Promise<ActiveDataset | null> {
  const row = await db.prepare(`SELECT d.revision, d.package_manifest_json, d.stations, d.first_year, d.last_year,
      r.release_id, r.release_date, r.internal_release, r.retained_at
    FROM dat05_datasets d JOIN dat05_releases r ON r.release_id = d.release_id
    WHERE d.active = 1`).first<{
    revision: string; package_manifest_json: string; stations: number; first_year: number | null; last_year: number | null;
    release_id: string; release_date: string; internal_release: string; retained_at: string;
  }>();
  if (!row) return null;
  const member = JSON.parse(row.package_manifest_json) as ChunkedFile;
  checkManifest(member);
  return { revision: row.revision, releaseId: row.release_id, releaseDate: row.release_date,
    internalRelease: row.internal_release, retainedAt: row.retained_at, member,
    stations: row.stations, firstYear: row.first_year, lastYear: row.last_year };
}

export interface StationLookup {
  release: { id: string; date: string; internalRelease: string; retainedAt: string };
  station: { id: string; name: string; jurisdiction: string; status: string | null; latitude: number | null;
    longitude: number | null; drainageArea: number | null; realTime: boolean };
  series: Record<string, { firstYear: number; lastYear: number; years: number; days: number }>;
}

export async function stationLookup(db: D1Database, id: string): Promise<StationLookup | null> {
  const dataset = await activeDataset(db);
  if (!dataset) return null;
  const row = await db.prepare(`SELECT station, name, jurisdiction, status, latitude, longitude, drainage_area, real_time
    FROM dat05_stations WHERE revision = ? AND station = ?`).bind(dataset.revision, id).first<{
    station: string; name: string; jurisdiction: string; status: string | null; latitude: number | null;
    longitude: number | null; drainage_area: number | null; real_time: number;
  }>();
  if (!row) return null;
  const coverage = await db.prepare(`SELECT series, min(year) AS first, max(year) AS last, count(*) AS years, sum(days) AS days
    FROM dat05_series WHERE revision = ? AND station = ? GROUP BY series`).bind(dataset.revision, id)
    .all<{ series: string; first: number; last: number; years: number; days: number }>();
  return {
    release: { id: dataset.releaseId, date: dataset.releaseDate, internalRelease: dataset.internalRelease, retainedAt: dataset.retainedAt },
    station: { id: row.station, name: row.name, jurisdiction: row.jurisdiction, status: row.status,
      latitude: row.latitude, longitude: row.longitude, drainageArea: row.drainage_area, realTime: row.real_time === 1 },
    series: Object.fromEntries(coverage.results.map(item =>
      [item.series, { firstYear: item.first, lastYear: item.last, years: item.years, days: item.days }])),
  };
}

export interface DailySeries {
  release: { id: string; date: string };
  station: string;
  series: Series;
  year: number;
  days: { date: string; value: number; symbol: string | null }[];
}

/**
 * A year of one station's daily series, read from the retained HYDAT.
 * The rowid range comes from D1; the rows come from the release's own pages.
 */
export async function dailySeries(db: D1Database, bucket: R2Bucket, query: {
  station: string; series: Series; year: number;
}): Promise<DailySeries | null> {
  const { station, series, year } = query;
  const dataset = await activeDataset(db);
  if (!dataset) return null;
  const present = await db.prepare('SELECT 1 AS present FROM dat05_stations WHERE revision = ? AND station = ?')
    .bind(dataset.revision, station).first<{ present: number }>();
  if (!present) return null;
  const range = await db.prepare(`SELECT first_rowid, last_rowid FROM dat05_series
    WHERE revision = ? AND station = ? AND series = ? AND year = ?`)
    .bind(dataset.revision, station, series, year).first<{ first_rowid: number; last_rowid: number }>();
  const days: DailySeries['days'] = [];
  if (range) {
    const reader = await SqliteReader.open(chunkedSource(bucket, dataset.member, { cacheChunks: 4 }));
    const table = reader.table(SERIES[series].table);
    for await (const { values } of reader.rowsBetween(table.rootPage, range.first_rowid, range.last_rowid)) {
      const row = Object.fromEntries(table.columns.map((column, index) => [column, values[index] ?? null]));
      if (row.STATION_NUMBER !== station || row.YEAR !== year) continue;
      // Days are validated against the calendar; the month row supplies up to 31.
      const projected = projectMonth(series, row).filter(value => value.date.startsWith(`${year}-`));
      for (const value of projected) days.push({ date: value.date, value: value.value, symbol: value.symbol });
    }
    days.sort((a, b) => a.date.localeCompare(b.date));
    if (days.length > 366) throw new Error('More than a year of daily values was read.');
  }
  return { release: { id: dataset.releaseId, date: dataset.releaseDate }, station, series, year, days };
}

/** The number of day columns a daily table carries, checked once by the reader. */
export const DAY_COLUMNS = DAYS;
