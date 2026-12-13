/**
 * The public HYDAT lookup contract.
 *
 * One definition of the paths, series names, year bounds and example station,
 * shared by the capabilities manifest and the Home surface that serves the
 * lookup, so what is advertised cannot drift from what is served.
 *
 * Client-safe: plain constants, path builders and a stateless route pattern,
 * with no Worker, Home or Cloudflare types.
 */

/** The source id, shared with the HYDAT entry in the corpus policies. */
export const HYDAT_SOURCE_ID = 'hydat';

/** The public route prefixes: one station per request, one year per request. */
export const HYDAT_PATHS = {
  station: '/api/hydat/station',
  series: '/api/hydat/series',
} as const;

/** The two served series; a request names exactly one. */
export const HYDAT_SERIES = ['flow', 'level'] as const;
export type HydatSeries = typeof HYDAT_SERIES[number];

/** The accepted year bounds; a request names exactly one integer year. */
export const HYDAT_MIN_YEAR = 1800;
export const HYDAT_MAX_YEAR = 2100;

/** A real station used in manifest examples; the release id is returned per response. */
export const HYDAT_EXAMPLE_STATION = '05JA004';

/** Seven alphanumerics, for example 05JA004: region, subdivision and station number. */
export const HYDAT_STATION = /^[0-9A-Z]{2}[0-9A-Z]{2}[0-9A-Z]{3}$/;

/** The public route shape: /api/hydat/{station|series}/<id>. */
export const HYDAT_ROUTE = /^\/api\/hydat\/(station|series)\/([^/]+)$/;

/** The manifest endpoint entries for the two parameterized routes. */
export const HYDAT_ENDPOINTS = [
  { path: `${HYDAT_PATHS.station}/<id>`,
    description: 'HYDAT station metadata, release identity and per-series coverage, with Environment and Climate Change Canada attribution.' },
  { path: `${HYDAT_PATHS.series}/<id>`,
    description: `One year of HYDAT daily values for a station; series=${HYDAT_SERIES.join('|')} and year between ${HYDAT_MIN_YEAR} and ${HYDAT_MAX_YEAR}.` },
] as const;

/** One station lookup, as advertised in the manifest. */
export function hydatStationPath(station: string): string {
  return `${HYDAT_PATHS.station}/${station}`;
}

/** One year of one series, as advertised in the manifest. */
export function hydatSeriesPath(station: string, series: HydatSeries, year: number): string {
  return `${HYDAT_PATHS.series}/${station}?${new URLSearchParams({ series, year: String(year) })}`;
}
