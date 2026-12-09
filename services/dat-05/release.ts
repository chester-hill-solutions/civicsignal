/**
 * The hosted DAT-05 bulk lane: probe, retain, ingest and activate one HYDAT release.
 *
 * Retention is the proven offline slice's shape made hosted: the publisher's zip
 * and its single SQLite member are both captured as content-addressed chunks,
 * the member is integrity-gated, and only the latest two dated releases are kept.
 * Ingestion walks the retained member once and records, per station, series and
 * year, the rowid range that serves it - so the serving database stays small and
 * a year-scoped query reads a handful of pages instead of a gigabyte.
 */
import { captureChunks, checkManifest, chunkedSource, listPrefixes, deletePrefix, putImmutable,
  type ChunkedFile } from './archive';
import { checkRelease, MEMBER, MEMBER_BOUND, named, projectMonth, releaseDate, RELEASE_URL, SERIES,
  STATION_COUNT, stationOf, type Series } from './hydat';
import { SqliteReader } from './sqlite';
import { memberStream, zipMembers } from './zip';

export const BASE = 'dat-05';
export const POINTER = `${BASE}/releases/latest.json`;
export const RETAINED = 2;

export interface ReleaseManifest {
  schemaVersion: 1;
  releaseId: string;
  releaseDate: string;
  url: string;
  retainedAt: string;
  zip: ChunkedFile;
  member: ChunkedFile;
  internalRelease: string;
  tables: number;
}

export const releasePrefix = (releaseId: string) => `${BASE}/releases/${releaseId}`;

/** Reads the release pointer, or null when nothing has been retained yet. */
export async function readPointer(bucket: R2Bucket): Promise<{ releaseId: string; releaseDate: string; retainedAt: string } | null> {
  const object = await bucket.get(POINTER);
  if (!object) return null;
  const pointer = await object.json<{ releaseId: string; releaseDate: string; retainedAt: string }>();
  if (!/^20\d{6}$/.test(pointer.releaseId) || pointer.releaseDate !== releaseDate(pointer.releaseId)) {
    throw new Error('The retained HYDAT release pointer is invalid.');
  }
  return pointer;
}

export async function readRelease(bucket: R2Bucket, releaseId: string): Promise<ReleaseManifest> {
  const object = await bucket.get(`${releasePrefix(releaseId)}/release.json`);
  if (!object) throw new Error(`Missing retained release ${releaseId}.`);
  const manifest = await object.json<ReleaseManifest>();
  if (manifest.schemaVersion !== 1 || manifest.releaseId !== releaseId || manifest.releaseDate !== releaseDate(releaseId)) {
    throw new Error(`The retained release manifest for ${releaseId} is invalid.`);
  }
  checkManifest(manifest.zip);
  checkManifest(manifest.member);
  return manifest;
}

/**
 * The weekly probe: read the publisher directory and compare its newest dated
 * release with the retained one. No payload bytes move when the id is unchanged.
 */
export async function probe(bucket: R2Bucket, fetchImpl: typeof fetch, latest: (html: string) => { releaseId: string; url: string }):
  Promise<{ releaseId: string; url: string; retained: string | null; changed: boolean }> {
  const response = await fetchImpl(RELEASE_URL, {
    headers: { 'user-agent': 'CivicSignal DAT-05 bulk lane' },
  });
  if (!response.ok) throw new Error(`The HYDAT directory answered HTTP ${response.status}.`);
  const listing = latest(await response.text());
  const pointer = await readPointer(bucket);
  return { ...listing, retained: pointer?.releaseId ?? null, changed: pointer?.releaseId !== listing.releaseId };
}

export interface RetainResult {
  status: 'unchanged' | 'retained';
  releaseId: string;
  pruned: string[];
  zipBytes: number;
  memberBytes: number;
}

/**
 * Retains one dated release (idempotent by release id) and prunes older ones.
 * The zip and the member are captured as chunks; the member is gated before the
 * release is recorded.
 */
export async function retain(bucket: R2Bucket, options: { releaseId: string; url: string; fetchImpl: typeof fetch;
  now: () => string; memberBound?: number }): Promise<RetainResult> {
  const { releaseId, url, fetchImpl, now } = options;
  const prefix = releasePrefix(releaseId);
  const existing = await bucket.get(`${prefix}/release.json`);
  if (existing) {
    // Idempotent by release id: the retained release is already the publisher's
    // dates artifact, so no payload bytes move.
    const manifest = await readRelease(bucket, releaseId);
    if (manifest.url !== url) throw new Error(`The retained release ${releaseId} was captured from another URL.`);
    return { status: 'unchanged', releaseId, pruned: [], zipBytes: manifest.zip.bytes, memberBytes: manifest.member.bytes };
  }
  const response = await fetchImpl(url, { headers: { 'user-agent': 'CivicSignal DAT-05 bulk lane' } });
  if (!response.ok || !response.body) throw new Error(`The HYDAT release answered HTTP ${response.status}.`);
  const zip = await captureChunks(bucket, `${prefix}/zip`, response.body);
  await putImmutable(bucket, `${prefix}/zip/manifest.json`, new TextEncoder().encode(JSON.stringify(zip)),
    { contentType: 'application/json' });
  const zipSource = chunkedSource(bucket, zip, { cacheChunks: 2 });
  const members = await zipMembers(zipSource);
  const member = members.length === 1 ? members[0] : undefined;
  if (!member || member.name !== MEMBER) throw new Error('The HYDAT release does not contain exactly one Hydat.sqlite3 member.');
  const bound = options.memberBound ?? MEMBER_BOUND;
  if (!(member.bytes > 0 && member.bytes <= bound)) throw new Error(`The HYDAT member exceeds its ${bound}-byte bound: ${member.bytes}`);
  const packageFile = await captureChunks(bucket, `${prefix}/package`, memberStream(zipSource, member, bound));
  await putImmutable(bucket, `${prefix}/package/manifest.json`, new TextEncoder().encode(JSON.stringify(packageFile)),
    { contentType: 'application/json' });
  const source = chunkedSource(bucket, packageFile, { cacheChunks: 2 });
  const reader = await SqliteReader.open(source);
  const version = [...await collect(reader.tableRows(reader.table('VERSION').rootPage))];
  const internalRelease = version.length === 1 ? String(version[0]?.values[1] ?? '') : '';
  const stations = [...await collect(reader.tableRows(reader.table('STATIONS').rootPage))].length;
  const checked = checkRelease({ releaseId, internalRelease, integrity: 'ok', tables: reader.tables().length, stations }, releaseId);
  const manifest: ReleaseManifest = {
    schemaVersion: 1, releaseId, releaseDate: releaseDate(releaseId), url, retainedAt: now(),
    zip, member: packageFile, internalRelease, tables: checked.tables,
  };
  await putImmutable(bucket, `${prefix}/release.json`, new TextEncoder().encode(JSON.stringify(manifest)),
    { contentType: 'application/json' });
  await bucket.put(POINTER, JSON.stringify({ releaseId, releaseDate: manifest.releaseDate, retainedAt: manifest.retainedAt }),
    { httpMetadata: { contentType: 'application/json' } });
  const pruned = await prune(bucket);
  return { status: 'retained', releaseId, pruned, zipBytes: zip.bytes, memberBytes: packageFile.bytes };
}

/** Keeps the newest `RETAINED` dated releases and deletes the rest. */
export async function prune(bucket: R2Bucket): Promise<string[]> {
  const ids = (await listPrefixes(bucket, `${BASE}/releases/`))
    .map(prefix => prefix.slice(`${BASE}/releases/`.length).replace(/\/$/, ''))
    .filter(id => /^20\d{6}$/.test(id))
    .sort();
  const kept = new Set(ids.slice(-RETAINED));
  const removed: string[] = [];
  for (const id of ids) {
    if (kept.has(id)) continue;
    await deletePrefix(bucket, `${releasePrefix(id)}/`);
    removed.push(id);
  }
  return removed;
}

async function collect<T>(rows: AsyncGenerator<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const row of rows) out.push(row);
  return out;
}

export interface IngestSummary {
  revision: string;
  rows: number;
  stations: number;
  years: number;
  days: number;
  firstYear: number | null;
  lastYear: number | null;
}

/** The serving revision identity for a retained release. */
export const revisionOf = (manifest: ReleaseManifest) => `${manifest.releaseId}-${manifest.member.sha256.slice(0, 12)}`;

/** Writes a multi-row insert in bounded D1 batches (100 bound parameters per query). */
export async function writeRows(db: D1Database, sql: string, columns: number, rows: unknown[][],
  options: { perStatement?: number; perBatch?: number } = {}): Promise<number> {
  const perStatement = options.perStatement ?? Math.floor(100 / columns);
  const perBatch = options.perBatch ?? 50;
  const statements: D1PreparedStatement[] = [];
  for (let index = 0; index < rows.length; index += perStatement) {
    const group = rows.slice(index, index + perStatement);
    const tuple = `(${Array.from({ length: columns }, () => '?').join(',')})`;
    statements.push(db.prepare(sql + ' VALUES ' + group.map(() => tuple).join(',')).bind(...group.flat()));
    if (statements.length === perBatch) await db.batch(statements.splice(0));
  }
  if (statements.length) await db.batch(statements);
  return rows.length;
}

/** Walks one daily table of the retained member, recording a rowid range per station and year. */
export async function scanSeries(db: D1Database, bucket: R2Bucket, manifest: ReleaseManifest, series: Series):
  Promise<IngestSummary> {
  const revision = revisionOf(manifest);
  const { table: tableName } = SERIES[series];
  const reader = await SqliteReader.open(chunkedSource(bucket, manifest.member, { cacheChunks: 3 }));
  const table = reader.table(tableName);
  const ranges = new Map<string, { first: number; last: number; months: number; days: number; year: number; station: string }>();
  let rows = 0;
  let days = 0;
  const stations = new Set<string>();
  let firstYear: number | null = null;
  let lastYear: number | null = null;
  for await (const { rowid, values } of reader.tableRows(table.rootPage)) {
    const row = named(table.columns, values as unknown[]);
    const station = row.STATION_NUMBER;
    const year = row.YEAR;
    if (typeof station !== 'string' || typeof year !== 'number') throw new Error(`A ${tableName} row is missing its station or year.`);
    const projected = projectMonth(series, row);
    const key = `${station}|${year}`;
    const range = ranges.get(key);
    if (range) { range.last = rowid; range.months++; range.days += projected.length; }
    else ranges.set(key, { first: rowid, last: rowid, months: 1, days: projected.length, year, station });
    rows++;
    days += projected.length;
    stations.add(station);
    firstYear = firstYear === null ? year : Math.min(firstYear, year);
    lastYear = lastYear === null ? year : Math.max(lastYear, year);
  }
  const entries = [...ranges.values()];
  await writeRows(db, `INSERT OR REPLACE INTO dat05_series
    (revision, station, series, year, first_rowid, last_rowid, months, days)`, 8,
    entries.map(entry => [revision, entry.station, series, entry.year, entry.first, entry.last, entry.months, entry.days]));
  return { revision, rows, stations: stations.size, years: entries.length, days, firstYear, lastYear };
}

/** Writes the station table of the retained member. */
export async function scanStations(db: D1Database, bucket: R2Bucket, manifest: ReleaseManifest): Promise<IngestSummary> {
  const revision = revisionOf(manifest);
  const reader = await SqliteReader.open(chunkedSource(bucket, manifest.member, { cacheChunks: 3 }));
  const table = reader.table('STATIONS');
  const rows: unknown[][] = [];
  const seen = new Set<string>();
  for await (const { values } of reader.tableRows(table.rootPage)) {
    const station = stationOf(named(table.columns, values as unknown[]));
    if (seen.has(station.id)) throw new Error(`Duplicate HYDAT station: ${station.id}`);
    seen.add(station.id);
    rows.push([revision, station.id, station.name, station.jurisdiction, station.status, station.latitude,
      station.longitude, station.drainageArea, station.realTime ? 1 : 0]);
  }
  if (rows.length !== STATION_COUNT) throw new Error(`HYDAT station count ${rows.length} differs from ${STATION_COUNT}.`);
  await writeRows(db, `INSERT OR REPLACE INTO dat05_stations
    (revision, station, name, jurisdiction, status, latitude, longitude, drainage_area, real_time)`, 9, rows);
  return { revision, rows: rows.length, stations: rows.length, years: 0, days: 0, firstYear: null, lastYear: null };
}

/** Marks a fully ingested revision as the one served, and prunes older revisions. */
export async function activate(db: D1Database, manifest: ReleaseManifest, summary: IngestSummary,
  now: () => string, options: { keep?: number } = {}): Promise<{ revision: string; active: boolean; pruned: string[] }> {
  const revision = revisionOf(manifest);
  const keep = options.keep ?? RETAINED;
  await db.batch([
    db.prepare(`INSERT OR REPLACE INTO dat05_releases
      (release_id, release_date, member_sha256, member_bytes, zip_sha256, zip_bytes, stations, internal_release, retained_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).bind(manifest.releaseId, manifest.releaseDate, manifest.member.sha256,
      manifest.member.bytes, manifest.zip.sha256, manifest.zip.bytes, STATION_COUNT, manifest.internalRelease, manifest.retainedAt),
    db.prepare(`INSERT OR REPLACE INTO dat05_datasets
      (revision, release_id, package_manifest_json, created_at, stations, first_year, last_year, active)
      VALUES (?,?,?,?,?,?,?,0)`).bind(revision, manifest.releaseId, JSON.stringify(manifest.member),
      now(), STATION_COUNT, summary.firstYear, summary.lastYear),
    db.prepare('UPDATE dat05_datasets SET active = 0 WHERE active = 1'),
  ]);
  await db.prepare('UPDATE dat05_datasets SET active = 1 WHERE revision = ?').bind(revision).run();
  const revisions = await db.prepare('SELECT revision FROM dat05_datasets ORDER BY created_at DESC, revision DESC').all<{ revision: string }>();
  const stale = revisions.results.map(row => row.revision).slice(keep);
  for (const old of stale) {
    await db.batch([
      db.prepare('DELETE FROM dat05_series WHERE revision = ?').bind(old),
      db.prepare('DELETE FROM dat05_stations WHERE revision = ?').bind(old),
      db.prepare('DELETE FROM dat05_datasets WHERE revision = ?').bind(old),
    ]);
  }
  return { revision, active: true, pruned: stale };
}
