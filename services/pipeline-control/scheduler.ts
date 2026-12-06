/** Five-field UTC cron matching and bounded occurrence enumeration.
 * Supports *, numbers, ranges, lists, names (JAN-DEC, SUN-SAT) and steps.
 * Day-of-month and day-of-week follow cron: both restricted means either. */
const NAMES: Record<string, number> = {
  SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6,
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};

function field(value: string, min: number, max: number, label: string): Set<number> {
  const values = new Set<number>();
  for (const part of value.split(',')) {
    const [range, stepText] = part.split('/');
    if (range === undefined || (stepText !== undefined && !/^[1-9][0-9]*$/u.test(stepText))) {
      throw new Error(`Invalid cron ${label} field: ${value}`);
    }
    const step = stepText === undefined ? 1 : Number(stepText);
    let start = min;
    let end = max;
    if (range !== '*') {
      const bounds = range.split('-');
      const parse = (text: string) => {
        const upper = text.toUpperCase();
        if (upper in NAMES) return NAMES[upper];
        if (!/^[0-9]+$/u.test(text)) throw new Error(`Invalid cron ${label} field: ${value}`);
        return Number(text);
      };
      start = parse(bounds[0] ?? '');
      end = bounds[1] === undefined ? start : parse(bounds[1]);
      if (bounds.length > 2) throw new Error(`Invalid cron ${label} field: ${value}`);
    }
    if (start < min || end > max || start > end) throw new Error(`Cron ${label} field out of range: ${value}`);
    for (let value = start; value <= end; value += step) values.add(value);
  }
  return values;
}

export interface ParsedCron {
  minutes: Set<number>; hours: Set<number>; days: Set<number>; months: Set<number>; weekdays: Set<number>;
  domRestricted: boolean; dowRestricted: boolean;
}

const cache = new Map<string, ParsedCron>();

export function parseCron(expression: string): ParsedCron {
  const cached = cache.get(expression);
  if (cached) return cached;
  const parts = expression.trim().split(/\s+/u);
  if (parts.length !== 5) throw new Error(`A cron needs five fields: ${expression}`);
  const [minute = '', hour = '', day = '', month = '', weekday = ''] = parts;
  const weekdays = field(weekday, 0, 7, 'weekday');
  if (weekdays.has(7)) { weekdays.delete(7); weekdays.add(0); }
  const parsed: ParsedCron = {
    minutes: field(minute, 0, 59, 'minute'), hours: field(hour, 0, 23, 'hour'),
    days: field(day, 1, 31, 'day'), months: field(month, 1, 12, 'month'), weekdays,
    domRestricted: day !== '*', dowRestricted: weekday !== '*',
  };
  cache.set(expression, parsed);
  return parsed;
}

function matches(cron: ParsedCron, at: Date): boolean {
  const dayMatches = cron.days.has(at.getUTCDate());
  const weekdayMatches = cron.weekdays.has(at.getUTCDay());
  const calendar = cron.domRestricted && cron.dowRestricted ? dayMatches || weekdayMatches
    : cron.domRestricted ? dayMatches : cron.dowRestricted ? weekdayMatches : true;
  return calendar && cron.minutes.has(at.getUTCMinutes()) && cron.hours.has(at.getUTCHours())
    && cron.months.has(at.getUTCMonth() + 1);
}

export function matchesCron(expression: string, at: Date): boolean {
  return matches(parseCron(expression), at);
}

/** Every occurrence at or after from (inclusive) and before to (exclusive). */
export function dueOccurrences(expression: string, from: number, to: number): number[] {
  if (to <= from) return [];
  const cron = parseCron(expression);
  const due: number[] = [];
  const at = new Date(Math.floor(from / 60_000) * 60_000);
  for (; at.getTime() < to; at.setTime(at.getTime() + 60_000)) {
    if (matches(cron, at)) due.push(at.getTime());
  }
  return due;
}
