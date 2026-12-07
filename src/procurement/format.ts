export type ProcurementLang = 'en' | 'fr';

/**
 * Date formatting for the public procurement surfaces.
 *
 * Dates are formatted in UTC on purpose: the source exports do not state a time
 * zone, so converting them to the reader's zone would invent an offset the
 * publisher never gave. Every surface that shows a procurement date uses these
 * helpers so the record page and the brief page cannot disagree.
 */
export function procurementLocale(lang: ProcurementLang) {
  return lang === 'fr' ? 'fr-CA' : 'en-CA';
}

export function formatProcurementDate(value: string | null | undefined, lang: ProcurementLang): string | null {
  if (!value) return null;
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return value;
  return new Intl.DateTimeFormat(procurementLocale(lang), { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, month - 1, day)));
}

export function formatProcurementDateTime(value: string | null | undefined, lang: ProcurementLang): string | null {
  if (!value) return null;
  const [dayPart, timePart] = value.split(/[T ]/);
  const date = formatProcurementDate(dayPart, lang);
  if (!date || !timePart) return date;
  return `${date}, ${timePart.slice(0, 5)}`;
}

/** A timestamp as observed: medium date, short time, explicitly UTC. */
export function formatProcurementObserved(value: string, lang: ProcurementLang): string {
  const at = new Date(value);
  return Number.isFinite(at.getTime())
    ? new Intl.DateTimeFormat(procurementLocale(lang), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(at) + ' UTC'
    : value;
}
