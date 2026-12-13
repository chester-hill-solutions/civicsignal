/**
 * The public HYDAT routes on the Home surface.
 *
 * DAT-05 has no public address of its own: its Worker is bound to Home as a
 * service and reached only here. This module validates a narrow request,
 * calls the binding, and wraps the derived station metadata or daily values
 * with the attribution the HYDAT terms require.
 *
 * Bounds: one station per request, one year per request, one of two series.
 * The station projection is whitelisted and a daily series is capped at a
 * calendar year (366 days), so the response cannot grow into a bulk export.
 */
import { newCorrelationId } from '../../src/http';
import {
  HYDAT_MAX_YEAR, HYDAT_MIN_YEAR, HYDAT_ROUTE, HYDAT_SERIES, HYDAT_STATION, type HydatSeries,
} from '../../src/routes/hydat-contract';
import type { AppEnv } from './app/env.server';

/** The binding path is a name, not a resolvable address; DAT-05 has no public URL. */
export const DAT_05_ORIGIN = 'https://dat-05.internal';
export const MAX_DAYS = 366;

const JSON_TYPE = 'application/json; charset=utf-8';
const CORS = { 'access-control-allow-origin': '*' };
const YEAR_ERROR = `year must be exactly one integer between ${HYDAT_MIN_YEAR} and ${HYDAT_MAX_YEAR}`;

export interface HydatAttribution {
  byline: string;
  publisher: string;
  licence: string;
  licenceUrl: string;
  sourceUrl: string;
  stationRecordUrl: string;
  derived: boolean;
  notice: string;
}

/** The byline and links the HYDAT terms require on every derived response. */
export function hydatAttribution(station: string): HydatAttribution {
  return {
    byline: 'Data Source: Environment and Climate Change Canada',
    publisher: 'Water Office, Environment and Climate Change Canada',
    licence: 'Open Government Licence – Canada 2.0',
    licenceUrl: 'https://open.canada.ca/en/open-government-licence-canada',
    sourceUrl: 'https://wateroffice.ec.gc.ca/',
    stationRecordUrl: `https://wateroffice.ec.gc.ca/report/real_time_e.html?stn=${encodeURIComponent(station)}`,
    derived: true,
    notice: 'Derived from HYDAT; not the official record. Environment and Climate Change Canada supplies the data "as is", without warranty of any kind.',
  };
}

function headers(cache: string, extra: Record<string, string> = {}): Record<string, string> {
  return { 'content-type': JSON_TYPE, 'cache-control': cache, 'x-content-type-options': 'nosniff', ...CORS, ...extra };
}

function reply(request: Request, body: unknown, status: number, cache: string, extra: Record<string, string> = {}): Response {
  return new Response(request.method === 'HEAD' ? null : JSON.stringify(body), { status, headers: headers(cache, extra) });
}

/** The API error envelope: HYDAT failures carry a code, correlation id and timestamp. */
function failure(request: Request, status: number, code: string, error: string, extra: Record<string, string> = {}): Response {
  const correlationId = newCorrelationId();
  return reply(request, { error, code, correlationId, timestamp: Date.now() }, status, 'no-store',
    { 'x-correlation-id': correlationId, ...extra });
}

/** The station fields the public surface serves: a fixed, small projection. */
interface UpstreamStation {
  release?: { id?: unknown; date?: unknown };
  station?: {
    id?: unknown; name?: unknown; jurisdiction?: unknown; status?: unknown;
    latitude?: unknown; longitude?: unknown; drainageArea?: unknown; realTime?: unknown;
  };
  series?: Record<string, { firstYear?: unknown; lastYear?: unknown; years?: unknown; days?: unknown } | undefined>;
}

interface UpstreamDaily {
  release?: { id?: unknown; date?: unknown };
  days?: unknown;
}

type UpstreamResult = { payload: unknown } | { response: Response };

function projectStation(payload: UpstreamStation) {
  const station = payload.station ?? {};
  const series: Record<string, { firstYear: unknown; lastYear: unknown; years: unknown; days: unknown }> = {};
  for (const name of HYDAT_SERIES) {
    const item = payload.series?.[name];
    if (!item) continue;
    series[name] = { firstYear: item.firstYear, lastYear: item.lastYear, years: item.years, days: item.days };
  }
  return {
    release: { id: payload.release?.id ?? null, date: payload.release?.date ?? null },
    station: {
      id: station.id ?? null, name: station.name ?? null, jurisdiction: station.jurisdiction ?? null,
      status: station.status ?? null, latitude: station.latitude ?? null, longitude: station.longitude ?? null,
      drainageArea: station.drainageArea ?? null, realTime: station.realTime ?? null,
    },
    series,
  };
}

function projectDaily(payload: UpstreamDaily, station: string, series: HydatSeries, year: number) {
  const source = Array.isArray(payload.days) ? payload.days : null;
  if (!source || source.length > MAX_DAYS) return null;
  const days = source.map((day) => {
    const row = day as { date?: unknown; value?: unknown; symbol?: unknown };
    return { date: row.date ?? null, value: row.value ?? null, symbol: row.symbol ?? null };
  });
  return {
    release: { id: payload.release?.id ?? null, date: payload.release?.date ?? null },
    station, series, year, days,
  };
}

type Coverage = { firstYear: number; lastYear: number };

/**
 * The per-series coverage for a station, read from the same binding only when
 * a year returned no days, so an empty year can say why it is empty.
 */
async function seriesCoverage(fetcher: Fetcher, station: string, series: HydatSeries): Promise<Coverage | null> {
  try {
    const upstream = await fetcher.fetch(new Request(`${DAT_05_ORIGIN}/stations/${encodeURIComponent(station)}`, {
      method: 'GET', headers: { accept: JSON_TYPE }, signal: AbortSignal.timeout(10_000),
    }));
    if (!upstream.ok) return null;
    const payload = await upstream.json() as UpstreamStation;
    const item = payload.series?.[series];
    const firstYear = item?.firstYear;
    const lastYear = item?.lastYear;
    return typeof firstYear === 'number' && typeof lastYear === 'number' ? { firstYear, lastYear } : null;
  } catch {
    return null;
  }
}

function coverageNote(series: HydatSeries, year: number, coverage: Coverage | null): string {
  if (!coverage) return `No daily ${series} values were returned for ${year}; this station's ${series} coverage could not be read.`;
  if (year < coverage.firstYear || year > coverage.lastYear) {
    return `${year} is outside this station's ${series} coverage (${coverage.firstYear}-${coverage.lastYear}); no daily values exist for it.`;
  }
  return `No daily ${series} values were published for ${year}; this station's ${series} coverage is ${coverage.firstYear}-${coverage.lastYear}.`;
}

function parseSeries(url: URL): HydatSeries | null {
  const requested = url.searchParams.getAll('series');
  return requested.length === 1 && HYDAT_SERIES.includes(requested[0] as HydatSeries)
    ? requested[0] as HydatSeries
    : null;
}

function parseYear(url: URL): number | null {
  const years = url.searchParams.getAll('year');
  if (years.length !== 1 || !/^[0-9]{4}$/.test(years[0] ?? '')) return null;
  const year = Number(years[0]);
  return Number.isInteger(year) && year >= HYDAT_MIN_YEAR && year <= HYDAT_MAX_YEAR ? year : null;
}

async function readUpstream(request: Request, fetcher: Fetcher, target: string): Promise<UpstreamResult> {
  let upstream: Response;
  try {
    upstream = await fetcher.fetch(new Request(target, {
      method: 'GET',
      headers: { accept: JSON_TYPE },
      signal: AbortSignal.timeout(10_000),
    }));
  } catch {
    return { response: failure(request, 504, 'UPSTREAM_UNAVAILABLE', 'hydat service timed out') };
  }
  if (upstream.status === 404) return { response: failure(request, 404, 'NOT_FOUND', 'unknown station') };
  if (!upstream.ok) return { response: failure(request, 502, 'UPSTREAM_UNAVAILABLE', 'hydat service error') };
  try {
    const payload: unknown = await upstream.json();
    if (payload && typeof payload === 'object') return { payload };
  } catch {
    // Fall through to the contract error below.
  }
  return { response: failure(request, 502, 'UPSTREAM_UNAVAILABLE', 'hydat service returned invalid JSON') };
}

/**
 * Answer a public HYDAT request, or return null when the path is not ours.
 * The caller applies the Home security headers; this module owns validation,
 * the service-binding call, attribution, bounds and the cache directive.
 */
export async function hydatPublicResponse(
  request: Request,
  env: Pick<AppEnv, 'DAT_05'>,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== '/api/hydat' && !url.pathname.startsWith('/api/hydat/')) return null;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: headers('no-store', { allow: 'GET, HEAD, OPTIONS' }) });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return failure(request, 405, 'METHOD_NOT_ALLOWED', 'method not allowed', { allow: 'GET, HEAD, OPTIONS' });
  }

  const match = HYDAT_ROUTE.exec(url.pathname);
  if (!match) return failure(request, 404, 'NOT_FOUND', 'not found');
  const route = match[1] as 'station' | 'series';
  const station = match[2] ?? '';
  if (!HYDAT_STATION.test(station)) return failure(request, 400, 'INVALID_ARGUMENT', 'invalid station');

  const fetcher = env.DAT_05;
  if (!fetcher) return failure(request, 503, 'UPSTREAM_UNAVAILABLE', 'hydat service unavailable');
  const base = `${DAT_05_ORIGIN}/stations/${encodeURIComponent(station)}`;

  if (route === 'station') {
    const upstream = await readUpstream(request, fetcher, base);
    if ('response' in upstream) return upstream.response;
    return reply(request, {
      schemaVersion: 1,
      data: projectStation(upstream.payload as UpstreamStation),
      attribution: hydatAttribution(station),
    }, 200, 'public, max-age=3600, stale-while-revalidate=86400');
  }

  const series = parseSeries(url);
  if (!series) return failure(request, 400, 'INVALID_ARGUMENT', 'series must be exactly one of flow or level');
  const year = parseYear(url);
  if (year === null) return failure(request, 400, 'INVALID_ARGUMENT', YEAR_ERROR);

  const upstream = await readUpstream(request, fetcher, `${base}/daily?series=${series}&year=${year}`);
  if ('response' in upstream) return upstream.response;
  const data = projectDaily(upstream.payload as UpstreamDaily, station, series, year);
  if (!data) return failure(request, 502, 'UPSTREAM_UNAVAILABLE', 'hydat service returned an out-of-bounds series');
  const empty = data.days.length === 0;
  const coverage = empty ? await seriesCoverage(fetcher, station, series) : null;
  const cache = year >= new Date().getUTCFullYear()
    ? 'public, max-age=300, stale-while-revalidate=600'
    : 'public, max-age=86400, stale-while-revalidate=604800';
  return reply(request, {
    schemaVersion: 1,
    data: { ...data, ...(coverage ? { coverage } : {}), ...(empty ? { coverageNote: coverageNote(series, year, coverage) } : {}) },
    attribution: hydatAttribution(station),
  }, 200, cache);
}
