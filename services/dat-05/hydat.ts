/**
 * The HYDAT release: what a valid one is, and how it becomes servable rows.
 *
 * HYDAT is the official historical hydrometric SQLite database. This module
 * owns the release gate (one member, bounded size, internal version date that
 * matches the public release id, integrity, station count) and the projection
 * of its wide monthly tables into one daily row per station, series, date and
 * value column.
 */

export const MEMBER = 'Hydat.sqlite3';
export const MEMBER_BOUND = 2_500_000_000;
export const STATION_COUNT = 8057;
export const RELEASE_URL = 'https://collaboration.cmc.ec.gc.ca/cmc/hydrometrics/www/';
export const RELEASE_PATTERN = /Hydat_sqlite3_(20\d{6})\.zip$/;

/** Daily value columns are FLOWn / LEVELn, one per day of the month. */
export const SERIES = {
  flow: { table: 'DLY_FLOWS', value: 'FLOW', symbol: 'FLOW_SYMBOL' },
  level: { table: 'DLY_LEVELS', value: 'LEVEL', symbol: 'LEVEL_SYMBOL' },
} as const;
export type Series = keyof typeof SERIES;
export const DAYS = 31;

export function releaseDate(releaseId: string): string {
  if (!/^20\d{6}$/.test(releaseId)) throw new Error(`Invalid HYDAT release id: ${releaseId}`);
  const date = `${releaseId.slice(0, 4)}-${releaseId.slice(4, 6)}-${releaseId.slice(6, 8)}`;
  if (new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw new Error(`Invalid HYDAT release date: ${releaseId}`);
  return date;
}

export function releaseUrl(releaseId: string): string {
  releaseDate(releaseId);
  return `${RELEASE_URL}Hydat_sqlite3_${releaseId}.zip`;
}

/** Picks the newest dated release from the publisher's directory listing. */
export function latestRelease(html: string): { releaseId: string; url: string } {
  const found = new Map<string, string>();
  for (const match of html.matchAll(/href="([^"]*Hydat_sqlite3_(20\d{6})\.zip)"/g)) {
    const [, href, id] = match;
    if (!href || !id) continue;
    found.set(id, new URL(href, RELEASE_URL).toString());
  }
  const ids = [...found.keys()].sort();
  const releaseId = ids.at(-1);
  const url = releaseId ? found.get(releaseId) : undefined;
  if (!releaseId || !url) throw new Error('The publisher directory lists no dated HYDAT SQLite release.');
  return { releaseId, url };
}

export interface ReleaseCheck {
  releaseId: string;
  internalRelease: string;
  integrity: 'ok';
  tables: number;
  stations: number;
}

/**
 * The gate every retained release must pass before it is served. Integrity is
 * established by content addressing (each chunk is checked against its name)
 * plus this structural read of the SQLite schema; the offline Python runner
 * keeps PRAGMA quick_check for the published archive.
 */
export function checkRelease(measured: ReleaseCheck, releaseId: string): ReleaseCheck {
  const date = releaseDate(releaseId);
  if (!measured.internalRelease.startsWith(date + ' ')) {
    throw new Error(`HYDAT internal version date ${measured.internalRelease} differs from the release ${date}.`);
  }
  if (measured.integrity !== 'ok') throw new Error('HYDAT integrity is not ok.');
  if (measured.stations !== STATION_COUNT) throw new Error(`HYDAT station count ${measured.stations} differs from ${STATION_COUNT}.`);
  if (!Number.isSafeInteger(measured.tables) || measured.tables < 33) throw new Error('HYDAT has fewer tables than expected.');
  return { ...measured, releaseId };
}

/** One servable daily value: a station, a series, a date and one value. */
export interface DailyValue {
  station: string;
  series: Series;
  date: string;
  value: number;
  symbol: string | null;
}

export interface Station {
  id: string;
  name: string;
  jurisdiction: string;
  status: string | null;
  latitude: number | null;
  longitude: number | null;
  drainageArea: number | null;
  realTime: boolean;
}

const pad = (value: number, width: number) => String(value).padStart(width, '0');

/** The calendar date a daily column holds, or null when it cannot exist. */
export function dayOf(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > DAYS) {
    return null;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/**
 * Projects one monthly row of a daily table into daily values.
 * `row` is decoded by column name; day n of the month is column n-1 of the
 * value block, and its symbol is the column after it.
 */
export function projectMonth(series: Series, row: Record<string, unknown>): DailyValue[] {
  const { value, symbol } = SERIES[series];
  const station = row.STATION_NUMBER;
  const year = row.YEAR;
  const month = row.MONTH;
  if (typeof station !== 'string' || typeof year !== 'number' || typeof month !== 'number') {
    throw new Error('A HYDAT daily row is missing its station, year or month.');
  }
  const values: DailyValue[] = [];
  for (let day = 1; day <= DAYS; day++) {
    const raw = row[value + day];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    const date = dayOf(year, month, day);
    if (!date) continue;
    const mark = row[symbol + day];
    values.push({ station, series, date, value: raw, symbol: typeof mark === 'string' && mark ? mark : null });
  }
  return values;
}

export function stationOf(row: Record<string, unknown>): Station {
  const number = row.STATION_NUMBER;
  if (typeof number !== 'string' || !/^[0-9A-Z]{2}[0-9A-Z]{2}[0-9A-Z]{3}$/.test(number)) {
    throw new Error(`Invalid HYDAT station number: ${String(number)}`);
  }
  const name = row.STATION_NAME;
  const jurisdiction = row.PROV_TERR_STATE_LOC;
  // Nine HYDAT stations carry no hydrometric status; it is served as absent.
  const status = typeof row.HYD_STATUS === 'string' ? row.HYD_STATUS : null;
  if (typeof name !== 'string' || typeof jurisdiction !== 'string') {
    throw new Error(`HYDAT station ${number} is missing its name or jurisdiction.`);
  }
  const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
  return {
    id: number, name, jurisdiction, status,
    latitude: finite(row.LATITUDE), longitude: finite(row.LONGITUDE),
    drainageArea: finite(row.DRAINAGE_AREA_GROSS), realTime: row.REAL_TIME === 1,
  };
}

/** Binds a decoded record to a named row object. */
export function named(columns: string[], values: unknown[]): Record<string, unknown> {
  if (values.length > columns.length) throw new Error('A HYDAT record has more values than its table has columns.');
  const row: Record<string, unknown> = {};
  columns.forEach((column, index) => { row[column] = values[index] ?? null; });
  return row;
}
