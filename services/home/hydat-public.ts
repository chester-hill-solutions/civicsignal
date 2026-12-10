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
import type { AppEnv } from './app/env.server';

/** The binding path is a name, not a resolvable address; DAT-05 has no public URL. */
export const DAT_05_ORIGIN = 'https://dat-05.internal';
export const MIN_YEAR = 1800;
export const MAX_YEAR = 2100;
export const YEARS_PER_REQUEST = 1;
export const MAX_DAYS = 366;
export const SERIES_NAMES = ['flow', 'level'] as const;

type Series = typeof SERIES_NAMES[number];

const STATION = /^[0-9A-Z]{2}[0-9A-Z]{2}[0-9A-Z]{3}$/;
const ROUTE = /^\/api\/hydat\/(station|series)\/([^/]+)$/;

const JSON_TYPE = 'application/json; charset=utf-8';
const CORS = { 'access-control-allow-origin': '*' };
const YEAR_ERROR = `year must be exactly one integer between ${MIN_YEAR} and ${MAX_YEAR}`;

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

function failure(request: Request, status: number, error: string, extra: Record<string, string> = {}): Response {
  return reply(request, { error }, status, 'no-store', extra);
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
  for (const name of SERIES_NAMES) {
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

function projectDaily(payload: UpstreamDaily, station: string, series: Series, year: number) {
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

function parseSeries(url: URL): Series | null {
  const requested = url.searchParams.getAll('series');
  return requested.length === 1 && SERIES_NAMES.includes(requested[0] as Series)
    ? requested[0] as Series
    : null;
}

function parseYear(url: URL): number | null {
  const years = url.searchParams.getAll('year');
  if (years.length !== 1 || !/^[0-9]{4}$/.test(years[0] ?? '')) return null;
  const year = Number(years[0]);
  return Number.isInteger(year) && year >= MIN_YEAR && year <= MAX_YEAR ? year : null;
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
    return { response: failure(request, 504, 'hydat service timed out') };
  }
  if (upstream.status === 404) return { response: failure(request, 404, 'unknown station') };
  if (!upstream.ok) return { response: failure(request, 502, 'hydat service error') };
  try {
    const payload: unknown = await upstream.json();
    if (payload && typeof payload === 'object') return { payload };
  } catch {
    // Fall through to the contract error below.
  }
  return { response: failure(request, 502, 'hydat service returned invalid JSON') };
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
    return failure(request, 405, 'method not allowed', { allow: 'GET, HEAD, OPTIONS' });
  }

  const match = ROUTE.exec(url.pathname);
  if (!match) return failure(request, 404, 'not found');
  const route = match[1] as 'station' | 'series';
  const station = match[2] ?? '';
  if (!STATION.test(station)) return failure(request, 400, 'invalid station');

  const fetcher = env.DAT_05;
  if (!fetcher) return failure(request, 503, 'hydat service unavailable');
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
  if (!series) return failure(request, 400, 'series must be exactly one of flow or level');
  const year = parseYear(url);
  if (year === null) return failure(request, 400, YEAR_ERROR);

  const upstream = await readUpstream(request, fetcher, `${base}/daily?series=${series}&year=${year}`);
  if ('response' in upstream) return upstream.response;
  const data = projectDaily(upstream.payload as UpstreamDaily, station, series, year);
  if (!data) return failure(request, 502, 'hydat service returned an out-of-bounds series');
  const cache = year >= new Date().getUTCFullYear()
    ? 'public, max-age=300, stale-while-revalidate=600'
    : 'public, max-age=86400, stale-while-revalidate=604800';
  return reply(request, { schemaVersion: 1, data, attribution: hydatAttribution(station) }, 200, cache);
}
