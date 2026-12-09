/**
 * The hosted DAT-05 bulk lane: probe, retain, ingest and activate one HYDAT release.
 *
 * Retention is the proven offline slice's shape made hosted: the publisher's zip
 * and its single SQLite member are both captured as content-addressed chunks,
 * the member is integrity-gated, and only the latest two dated releases are kept.
 * Ingestion walks the retained member once and records, per station, series and
 * year, the rowid range that serves it - so the serving database stays small and
 * a year-scoped query reads a handful of pages instead of a gigabyte.
 *
 * A dated release id is not trusted blindly. When the publisher still lists the
 * retained id, the source is re-identified cheaply (HEAD validators, then the
 * zip's central directory over a byte range) and a silent revision is retained
 * again under the same id. Nothing is deleted before a verified replacement:
 * the old member chunks stay readable while the new revision is ingested, and
 * the zip chunks are only reclaimed after the new revision is activated.
 */
import { captureChunks, checkManifest, chunkedSource, deletePrefix, listPrefixes,
  verifyChunkedFile, type ChunkedFile } from './archive';
import { checkRelease, MEMBER, MEMBER_BOUND, named, projectMonth, releaseDate, RELEASE_URL, SERIES,
  STATION_COUNT, stationOf, type Series } from './hydat';
import { SqliteReader, type ByteSource } from './sqlite';
import { memberStream, zipDirectory, zipMembers } from './zip';

export const BASE = 'dat-05';
export const POINTER = `${BASE}/releases/latest.json`;
export const RETAINED = 2;
export const USER_AGENT = 'CivicSignal DAT-05 bulk lane';

export interface ReleaseManifest {
  schemaVersion: 1;
  releaseId: string;
  releaseDate: string;
  url: string;
  retainedAt: string;
  zip: ChunkedFile;
  /** The zip chunks are gone; the manifest keeps their identity for provenance. */
  zipPruned?: boolean;
  prunedAt?: string;
  member: ChunkedFile;
  internalRelease: string;
  tables: number;
  /** What the publisher served when this release was captured. */
  source?: ReleaseSource;
}

/** HTTP identity of the publisher's artifact, recorded at retain time. */
export interface SourceIdentity {
  contentLength: number | null;
  etag: string | null;
  lastModified: string | null;
}

export interface ReleaseSource extends SourceIdentity {
  /** CRC-32 the zip central directory declares for the member. */
  memberCrc32: number | null;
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

function headerIdentity(headers: Headers): SourceIdentity {
  const raw = headers.get('content-length');
  const length = raw === null ? Number.NaN : Number(raw);
  return {
    contentLength: Number.isSafeInteger(length) && length >= 0 ? length : null,
    etag: headers.get('etag'),
    lastModified: headers.get('last-modified'),
  };
}

/** HEADs the release URL: the cheap identity of what the publisher serves now. */
export async function sourceIdentity(fetchImpl: typeof fetch, url: string): Promise<SourceIdentity> {
  const response = await fetchImpl(url, { method: 'HEAD', headers: { 'user-agent': USER_AGENT } });
  if (!response.ok) throw new Error(`The HYDAT release answered HTTP ${response.status} to a probe.`);
  return headerIdentity(response.headers);
}

/** A random-access view of the publisher's artifact over HTTP byte ranges. */
function rangedSource(fetchImpl: typeof fetch, url: string, size: number): ByteSource {
  return {
    size,
    async read(offset, length) {
      if (offset < 0 || length < 0 || offset + length > size) throw new Error('Read outside the publisher range.');
      const response = await fetchImpl(url, {
        headers: { 'user-agent': USER_AGENT, range: `bytes=${offset}-${offset + length - 1}` },
      });
      if (response.status !== 206) {
        await response.body?.cancel();
        throw new Error(`The HYDAT release answered HTTP ${response.status} to a range read.`);
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength !== length) throw new Error('The HYDAT release returned a short range.');
      return bytes;
    },
  };
}

/** The member's declared size and CRC, read from the publisher's central directory only. */
async function sourceMember(fetchImpl: typeof fetch, url: string, size: number): Promise<{ bytes: number; crc32: number } | null> {
  try {
    const member = (await zipDirectory(rangedSource(fetchImpl, url, size))).find(entry => entry.name === MEMBER);
    return member ? { bytes: member.bytes, crc32: member.crc32 } : null;
  } catch {
    // A source that will not serve ranges cannot be sampled; its validators
    // (or a full download) decide instead.
    return null;
  }
}

async function retainedMemberCrc32(bucket: R2Bucket, manifest: ReleaseManifest): Promise<number | null> {
  const recorded = manifest.source?.memberCrc32;
  if (typeof recorded === 'number') return recorded;
  if (manifest.zipPruned) return null;
  try {
    const entries = await zipDirectory(chunkedSource(bucket, manifest.zip, { cacheChunks: 2 }));
    return entries.find(entry => entry.name === MEMBER)?.crc32 ?? null;
  } catch {
    return null;
  }
}

export interface SourceCheck {
  confirmed: boolean;
  identity: SourceIdentity;
  memberCrc32: number | null;
}

/**
 * Compares the retained release with what the publisher serves now.
 * A length mismatch is decisive. Otherwise at least one strong check must
 * match: an ETag, a Last-Modified, or the member's central-directory CRC.
 * Without a strong check the release is treated as unconfirmed, never as
 * unchanged.
 */
export async function confirmSource(bucket: R2Bucket, manifest: ReleaseManifest,
  identity: SourceIdentity, fetchImpl: typeof fetch): Promise<SourceCheck> {
  const memberCrc32 = await retainedMemberCrc32(bucket, manifest);
  const expectedLength = manifest.source?.contentLength ?? manifest.zip.bytes;
  if (identity.contentLength !== null && identity.contentLength !== expectedLength) {
    return { confirmed: false, identity, memberCrc32 };
  }
  let strong = false;
  if (manifest.source?.etag && identity.etag) {
    if (manifest.source.etag !== identity.etag) return { confirmed: false, identity, memberCrc32 };
    strong = true;
  }
  if (manifest.source?.lastModified && identity.lastModified) {
    if (manifest.source.lastModified !== identity.lastModified) return { confirmed: false, identity, memberCrc32 };
    strong = true;
  }
  const size = identity.contentLength ?? expectedLength;
  if (memberCrc32 !== null && size !== null) {
    const member = await sourceMember(fetchImpl, manifest.url, size);
    if (member && (member.bytes !== manifest.member.bytes || member.crc32 !== memberCrc32)) {
      return { confirmed: false, identity, memberCrc32 };
    }
    if (member) strong = true;
  }
  return { confirmed: strong, identity, memberCrc32 };
}

/** Records the publisher identity once, without moving any payload bytes. */
async function recordSource(bucket: R2Bucket, manifest: ReleaseManifest, identity: SourceIdentity,
  memberCrc32: number | null): Promise<void> {
  const key = `${releasePrefix(manifest.releaseId)}/release.json`;
  const current = await bucket.get(key);
  if (!current) throw new Error(`Missing retained release ${manifest.releaseId}.`);
  const updated: ReleaseManifest = { ...manifest, source: { ...identity, memberCrc32 } };
  const saved = await bucket.put(key, JSON.stringify(updated), {
    onlyIf: { etagMatches: current.etag }, httpMetadata: { contentType: 'application/json' },
  });
  if (!saved) throw new Error('The retained release changed while its source identity was recorded.');
}

/**
 * The weekly probe: read the publisher directory and compare its newest dated
 * release with the retained one. When the id is unchanged the retained artifact
 * is confirmed against the source; a silent revision counts as changed.
 */
export async function probe(bucket: R2Bucket, fetchImpl: typeof fetch, latest: (html: string) => { releaseId: string; url: string }):
  Promise<{ releaseId: string; url: string; retained: string | null; changed: boolean; confirmed: boolean }> {
  const response = await fetchImpl(RELEASE_URL, { headers: { 'user-agent': USER_AGENT } });
  if (!response.ok) throw new Error(`The HYDAT directory answered HTTP ${response.status}.`);
  const listing = latest(await response.text());
  const pointer = await readPointer(bucket);
  if (!pointer || pointer.releaseId !== listing.releaseId) {
    return { ...listing, retained: pointer?.releaseId ?? null, changed: true, confirmed: false };
  }
  const manifest = await readRelease(bucket, pointer.releaseId);
  const identity = await sourceIdentity(fetchImpl, listing.url);
  const check = await confirmSource(bucket, manifest, identity, fetchImpl);
  if (check.confirmed && (!manifest.source || manifest.source.memberCrc32 === null)) {
    await recordSource(bucket, manifest, identity, check.memberCrc32);
  }
  return { ...listing, retained: pointer.releaseId, changed: !check.confirmed, confirmed: check.confirmed };
}

export interface RetainResult {
  status: 'unchanged' | 'retained';
  releaseId: string;
  /** True when the same dated id was captured again because its bytes moved. */
  replaced: boolean;
  pruned: string[];
  zipBytes: number;
  memberBytes: number;
}

/**
 * Retains one dated release (idempotent by release id) and prunes older ones.
 * The zip and the member are captured as chunks; the member is gated before the
 * release is recorded. When the id is unchanged but the source identity is not,
 * the capture is replaced under the same id - the old manifest and chunks stay
 * until the new release record is written, and the old active revision stays
 * until the new one is activated.
 */
export async function retain(bucket: R2Bucket, options: { releaseId: string; url: string; fetchImpl: typeof fetch;
  now: () => string; memberBound?: number }): Promise<RetainResult> {
  const { releaseId, url, fetchImpl, now } = options;
  const prefix = releasePrefix(releaseId);
  const key = `${prefix}/release.json`;
  const existing = await bucket.get(key);
  if (existing) {
    const manifest = await readRelease(bucket, releaseId);
    if (manifest.url !== url) throw new Error(`The retained release ${releaseId} was captured from another URL.`);
    const identity = await sourceIdentity(fetchImpl, url);
    const check = await confirmSource(bucket, manifest, identity, fetchImpl);
    if (check.confirmed) {
      if (!manifest.source || manifest.source.memberCrc32 === null) {
        await recordSource(bucket, manifest, identity, check.memberCrc32);
      }
      return { status: 'unchanged', releaseId, replaced: false, pruned: [],
        zipBytes: manifest.zip.bytes, memberBytes: manifest.member.bytes };
    }
  }
  const response = await fetchImpl(url, { headers: { 'user-agent': USER_AGENT } });
  if (!response.ok || !response.body) throw new Error(`The HYDAT release answered HTTP ${response.status}.`);
  const identity = headerIdentity(response.headers);
  const zip = await captureChunks(bucket, `${prefix}/zip`, response.body);
  await bucket.put(`${prefix}/zip/manifest.json`, JSON.stringify(zip), { httpMetadata: { contentType: 'application/json' } });
  const zipSource = chunkedSource(bucket, zip, { cacheChunks: 2 });
  const members = await zipMembers(zipSource);
  const member = members.length === 1 ? members[0] : undefined;
  if (!member || member.name !== MEMBER) throw new Error('The HYDAT release does not contain exactly one Hydat.sqlite3 member.');
  const bound = options.memberBound ?? MEMBER_BOUND;
  if (!(member.bytes > 0 && member.bytes <= bound)) throw new Error(`The HYDAT member exceeds its ${bound}-byte bound: ${member.bytes}`);
  const packageFile = await captureChunks(bucket, `${prefix}/package`, memberStream(zipSource, member, bound));
  await bucket.put(`${prefix}/package/manifest.json`, JSON.stringify(packageFile), { httpMetadata: { contentType: 'application/json' } });
  const source = chunkedSource(bucket, packageFile, { cacheChunks: 2 });
  const reader = await SqliteReader.open(source);
  const version = [...await collect(reader.tableRows(reader.table('VERSION').rootPage))];
  const internalRelease = version.length === 1 ? String(version[0]?.values[1] ?? '') : '';
  const stations = [...await collect(reader.tableRows(reader.table('STATIONS').rootPage))].length;
  const checked = checkRelease({ releaseId, internalRelease, integrity: 'ok', tables: reader.tables().length, stations }, releaseId);
  const manifest: ReleaseManifest = {
    schemaVersion: 1, releaseId, releaseDate: releaseDate(releaseId), url, retainedAt: now(),
    zip, member: packageFile, internalRelease, tables: checked.tables,
    source: { ...identity, memberCrc32: member.crc32 },
  };
  const saved = await bucket.put(key, JSON.stringify(manifest), {
    onlyIf: existing ? { etagMatches: existing.etag } : { etagDoesNotMatch: '*' },
    httpMetadata: { contentType: 'application/json' },
  });
  if (!saved) throw new Error('The retained release changed while it was being replaced.');
  await bucket.put(POINTER, JSON.stringify({ releaseId, releaseDate: manifest.releaseDate, retainedAt: manifest.retainedAt }),
    { httpMetadata: { contentType: 'application/json' } });
  const pruned = await prune(bucket);
  return { status: 'retained', releaseId, replaced: existing !== null, pruned,
    zipBytes: zip.bytes, memberBytes: packageFile.bytes };
}

/** Keeps the newest `RETAINED` dated releases (and always the pointed one) and deletes the rest. */
export async function prune(bucket: R2Bucket): Promise<string[]> {
  const pointer = await readPointer(bucket);
  const ids = (await listPrefixes(bucket, `${BASE}/releases/`))
    .map(prefix => prefix.slice(`${BASE}/releases/`.length).replace(/\/$/, ''))
    .filter(id => /^20\d{6}$/.test(id))
    .sort();
  const kept = new Set(ids.slice(-RETAINED));
  // A publisher rollback must never delete the release the pointer names.
  if (pointer) kept.add(pointer.releaseId);
  const removed: string[] = [];
  for (const id of ids) {
    if (kept.has(id)) continue;
    await deletePrefix(bucket, `${releasePrefix(id)}/`);
    removed.push(id);
  }
  return removed;
}

export interface ZipPruneResult {
  releaseId: string;
  zipObjects: number;
  zipBytes: number;
  memberSha256: string;
  prunedAt: string;
}

/**
 * Reclaims the zip chunks once the member package exists and the member has
 * been replayed out of R2 against its recorded hash.
 *
 * The guarantee given up is restoring the publisher's original zip from our
 * storage: the member (the SQLite database we serve) still restores exactly,
 * and the manifest keeps the zip's size, SHA-256 and source identity so a fresh
 * download can be checked against it. The source is public and dated, so the
 * zip remains obtainable; it is just no longer retained by us.
 */
export async function pruneReleaseChunks(bucket: R2Bucket, releaseId: string,
  now: () => string): Promise<ZipPruneResult> {
  const manifest = await readRelease(bucket, releaseId);
  const prunedAt = now();
  if (manifest.zipPruned) {
    return { releaseId, zipObjects: 0, zipBytes: 0, memberSha256: manifest.member.sha256, prunedAt };
  }
  const digest = await verifyChunkedFile(bucket, manifest.member);
  const key = `${releasePrefix(releaseId)}/release.json`;
  const current = await bucket.get(key);
  if (!current) throw new Error(`Missing retained release ${releaseId}.`);
  const updated: ReleaseManifest = { ...manifest, zipPruned: true, prunedAt };
  const saved = await bucket.put(key, JSON.stringify(updated), {
    onlyIf: { etagMatches: current.etag }, httpMetadata: { contentType: 'application/json' },
  });
  if (!saved) throw new Error('The retained release changed while its zip chunks were pruned.');
  let zipObjects = 0;
  let zipBytes = 0;
  for (const chunk of manifest.zip.chunks) {
    const object = await bucket.head(chunk.key);
    if (!object) continue;
    zipObjects += 1;
    zipBytes += object.size;
    await bucket.delete(chunk.key);
  }
  const leftovers = await deletePrefix(bucket, `${releasePrefix(releaseId)}/zip/chunks/`);
  zipObjects += leftovers.objects;
  zipBytes += leftovers.bytes;
  await bucket.delete(`${releasePrefix(releaseId)}/zip/manifest.json`);
  return { releaseId, zipObjects, zipBytes, memberSha256: digest, prunedAt };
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
    db.prepare(`INSERT INTO dat05_releases
      (release_id, release_date, member_sha256, member_bytes, zip_sha256, zip_bytes, stations, internal_release, retained_at)
      VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(release_id) DO UPDATE SET release_date = excluded.release_date,
        member_sha256 = excluded.member_sha256, member_bytes = excluded.member_bytes,
        zip_sha256 = excluded.zip_sha256, zip_bytes = excluded.zip_bytes, stations = excluded.stations,
        internal_release = excluded.internal_release, retained_at = excluded.retained_at`)
      .bind(manifest.releaseId, manifest.releaseDate, manifest.member.sha256,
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