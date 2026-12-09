import { deflateRawSync } from 'node:zlib';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import type { DatabaseSync as SqliteDatabase } from 'node:sqlite';
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };

/**
 * A small HYDAT-shaped SQLite database: the real table and column names, the
 * real station count, and a handful of daily rows across two stations and
 * three years. Built by SQLite itself, so the reader is tested against a
 * database it did not write.
 */
const FIXTURES = new Map<string, Uint8Array>();

export function hydatFixture(options: { stations?: number; release?: string; variant?: string } = {}): Uint8Array {
  const stations = options.stations ?? 8057;
  const release = options.release ?? '2026-10-19';
  const variant = options.variant ?? '';
  const memo = `${stations}/${release}/${variant}`;
  const cached = FIXTURES.get(memo);
  if (cached) return cached;
  const directory = mkdtempSync(join(tmpdir(), 'dat-05-fixture-'));
  const path = join(directory, 'Hydat.sqlite3');
  const db = new DatabaseSync(path);
  try {
    db.exec('CREATE TABLE VERSION(Version TEXT, Date TEXT)');
    db.exec(`CREATE TABLE STATIONS(STATION_NUMBER TEXT, STATION_NAME TEXT, PROV_TERR_STATE_LOC TEXT,
      REGIONAL_OFFICE_ID TEXT, HYD_STATUS TEXT, SED_STATUS TEXT, LATITUDE DOUBLE, LONGITUDE DOUBLE,
      DRAINAGE_AREA_GROSS DOUBLE, DRAINAGE_AREA_EFFECT DOUBLE, RHBN INTEGER, REAL_TIME INTEGER,
      CONTRIBUTOR_ID INTEGER, OPERATOR_ID INTEGER, DATUM_ID INTEGER)`);
    const days = Array.from({ length: 31 }, (_, index) => `FLOW${index + 1} DOUBLE, FLOW_SYMBOL${index + 1} TEXT`).join(', ');
    const levelDays = Array.from({ length: 31 }, (_, index) => `LEVEL${index + 1} DOUBLE, LEVEL_SYMBOL${index + 1} TEXT`).join(', ');
    db.exec(`CREATE TABLE DLY_FLOWS(STATION_NUMBER TEXT, YEAR INTEGER, MONTH INTEGER, FULL_MONTH INTEGER,
      NO_DAYS INTEGER, MONTHLY_MEAN DOUBLE, MONTHLY_TOTAL DOUBLE, FIRST_DAY_MIN INTEGER, MIN DOUBLE,
      FIRST_DAY_MAX INTEGER, MAX DOUBLE, ${days})`);
    db.exec(`CREATE TABLE DLY_LEVELS(STATION_NUMBER TEXT, YEAR INTEGER, MONTH INTEGER, PRECISION_CODE INTEGER,
      FULL_MONTH INTEGER, NO_DAYS INTEGER, MONTHLY_MEAN DOUBLE, MONTHLY_TOTAL DOUBLE, FIRST_DAY_MIN INTEGER,
      MIN DOUBLE, FIRST_DAY_MAX INTEGER, MAX DOUBLE, ${levelDays})`);
    // The rest of HYDAT's 33 tables, so the release gate is exercised as in production.
    for (const table of ['AGENCY_LIST', 'ANNUAL_INSTANT_PEAKS', 'ANNUAL_STATISTICS', 'CONCENTRATION_SYMBOLS', 'DATA_SYMBOLS',
      'DATA_TYPES', 'DATUM_LIST', 'MEASUREMENT_CODES', 'OPERATION_CODES', 'PEAK_CODES', 'PRECISION_CODES', 'REGIONAL_OFFICE_LIST',
      'SAMPLE_REMARK_CODES', 'SED_DATA_TYPES', 'SED_DLY_LOADS', 'SED_DLY_SUSCON', 'SED_SAMPLES', 'SED_SAMPLES_PSD',
      'SED_VERTICAL_LOCATION', 'SED_VERTICAL_SYMBOLS', 'STN_DATA_COLLECTION', 'STN_DATA_RANGE', 'STN_DATUM_CONVERSION',
      'STN_DATUM_UNRELATED', 'STN_OPERATION_SCHEDULE', 'STN_REGULATION', 'STN_REMARK_CODES', 'STN_REMARKS', 'STN_STATUS_CODES']) {
      db.exec(`CREATE TABLE ${table}(ID INTEGER)`);
    }
    db.prepare('INSERT INTO VERSION VALUES (?,?)').run('1.0', `${release} 07:27:03.999`);
    const insertStation = db.prepare('INSERT INTO STATIONS VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    for (let index = 0; index < stations; index++) {
      insertStation.run(stationId(index), `Station ${index}${variant}`, index % 3 === 0 ? 'BC' : 'ON', '5',
        index % 13 === 5 ? null : index % 7 === 0 ? 'D' : 'A',
        null, 49 + index / 1000, -123 - index / 1000, 100 + index, null, 0, index % 11 === 0 ? 1 : 0, 1, 2, 3);
    }
    const flowColumns = 11 + 62;
    const flow = db.prepare(`INSERT INTO DLY_FLOWS VALUES (${Array.from({ length: flowColumns }, () => '?').join(',')})`);
    const levelColumns = 12 + 62;
    const level = db.prepare(`INSERT INTO DLY_LEVELS VALUES (${Array.from({ length: levelColumns }, () => '?').join(',')})`);
    const daysOf = (values: (number | null)[], symbols: (string | null)[]) =>
      Array.from({ length: 31 }, (_, index) => [values[index] ?? null, symbols[index] ?? null]).flat();
    const flowRow = (station: string, year: number, month: number, values: (number | null)[], symbols: (string | null)[]) =>
      [station, year, month, 1, 31, null, null, null, null, null, null, ...daysOf(values, symbols)];
    const levelRow = (station: string, year: number, month: number, values: (number | null)[], symbols: (string | null)[]) =>
      [station, year, month, 8, 1, 31, null, null, null, null, null, null, ...daysOf(values, symbols)];
    // Station 0: a full January 2025, a leap February 2024 and one 2023 row.
    flow.run(...flowRow(stationId(0), 2025, 1, [10.5, 11, 12, null], [null, 'B', null, null]));
    flow.run(...flowRow(stationId(0), 2024, 2, [20, 21], [null, 'E']));
    flow.run(...flowRow(stationId(0), 2023, 12, [30], []));
    // Station 1: the same year 2025, different month.
    flow.run(...flowRow(stationId(1), 2025, 3, [40, 41, 42], []));
    level.run(...levelRow(stationId(0), 2025, 1, [1.5, 2.5], []));
    level.run(...levelRow(stationId(1), 2025, 1, [3.5], ['B']));
    const bytes = new Uint8Array(readFileSync(path));
    FIXTURES.set(memo, bytes);
    return bytes;
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

export function stationId(index: number): string {
  return `${String(Math.floor(index / 1000)).padStart(2, '0')}AA${String(index % 1000).padStart(3, '0')}`;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A one-member zip, deflated, as the publisher ships HYDAT. */
export function zipOf(name: string, bytes: Uint8Array): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  const compressed = new Uint8Array(deflateRawSync(bytes));
  const crc = crc32(bytes);
  const local = new Uint8Array(30 + nameBytes.length + compressed.length);
  const localView = new DataView(local.buffer);
  localView.setUint32(0, 0x04034b50, true);
  localView.setUint16(4, 20, true);
  localView.setUint16(8, 8, true);
  localView.setUint32(14, crc, true);
  localView.setUint32(18, compressed.length, true);
  localView.setUint32(22, bytes.length, true);
  localView.setUint16(26, nameBytes.length, true);
  local.set(nameBytes, 30);
  local.set(compressed, 30 + nameBytes.length);
  const central = new Uint8Array(46 + nameBytes.length);
  const centralView = new DataView(central.buffer);
  centralView.setUint32(0, 0x02014b50, true);
  centralView.setUint16(4, 20, true);
  centralView.setUint16(6, 20, true);
  centralView.setUint16(10, 8, true);
  centralView.setUint32(16, crc, true);
  centralView.setUint32(20, compressed.length, true);
  centralView.setUint32(24, bytes.length, true);
  centralView.setUint16(28, nameBytes.length, true);
  centralView.setUint32(42, 0, true);
  central.set(nameBytes, 46);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, 1, true);
  eocdView.setUint16(10, 1, true);
  eocdView.setUint32(12, central.length, true);
  eocdView.setUint32(16, local.length, true);
  const out = new Uint8Array(local.length + central.length + eocd.length);
  out.set(local, 0);
  out.set(central, local.length);
  out.set(eocd, local.length + central.length);
  return out;
}

/**
 * Pads a zip to an exact length with an end-of-central-directory comment.
 * Lets a test serve two different archives with the same HTTP identity, so a
 * silent revision can only be caught by reading the central directory.
 */
export function padZip(bytes: Uint8Array, length: number): Uint8Array {
  if (length < bytes.length || length - bytes.length > 0xffff) throw new Error('Cannot pad the zip to that length.');
  const padded = new Uint8Array(length);
  padded.set(bytes);
  const view = new DataView(padded.buffer);
  view.setUint16(bytes.length - 2, length - bytes.length, true);
  return padded;
}

/** The publisher's HYDAT directory listing. */
export function directoryListing(releaseId: string): string {
  return `<html><body><a href="Hydat_sqlite3_${releaseId}.zip">Hydat_sqlite3_${releaseId}.zip</a>
<a href="Hydat_mdb_${releaseId}.zip">Hydat_mdb_${releaseId}.zip</a></body></html>`;
}
