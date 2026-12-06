/**
 * The single procurement stale threshold.
 *
 * Every consumer imports this constant instead of defining its own value:
 * the chain coverage builder, the materializer, the daily refresh receipt,
 * the record-view stale copy, and the serve-time coverage recomputation.
 * Keeping the definition here — dependency-free — matters because the
 * record view is bundled for the browser route component: defining it in
 * the chain read model would pull that whole (zod schema) module into the
 * presentation bundle. No existing light module in this directory owns
 * coverage staleness, so this small module is the one authoritative home.
 *
 * Boundary semantics: stale iff age > PROCUREMENT_STALE_AFTER_HOURS
 * (strictly greater), matching the user-facing copy "More than 24 hours
 * old". Exactly 24 hours is fresh.
 */
export const PROCUREMENT_STALE_AFTER_HOURS = 24;

const HOUR_MS = 3_600_000;

function toMs(value: string | number | Date): number {
  if (value instanceof Date) return value.getTime();
  return typeof value === 'number' ? value : Date.parse(value);
}

/** Display age in hours (one decimal), clamped at zero; not for the boundary test. */
export function procurementAgeHours(
  dataThroughAt: string | number | Date,
  nowAt: string | number | Date,
): number {
  const delta = toMs(nowAt) - toMs(dataThroughAt);
  return Number.isFinite(delta) && delta > 0 ? Math.round((delta / HOUR_MS) * 10) / 10 : 0;
}

/**
 * Boundary test on the unrounded delta: stale iff age > 24h. Exactly 24h
 * is fresh. Comparing the rounded display age instead would misclassify
 * 24h01m (which displays as 24.0 hours) as fresh.
 */
export function isProcurementStale(
  dataThroughAt: string | number | Date,
  nowAt: string | number | Date,
): boolean {
  const through = toMs(dataThroughAt);
  const now = toMs(nowAt);
  return Number.isFinite(through) && Number.isFinite(now)
    && now - through > PROCUREMENT_STALE_AFTER_HOURS * HOUR_MS;
}
