/**
 * Toronto wall-clock helpers shared by ParlVu discovery and the sitting answer.
 *
 * ParlVu publishes local wall-clock strings without an offset (for example
 * `2026-12-09T14:00:00`). These helpers turn them into instants and back, so
 * the answer can state "checked 14:05" without guessing an offset.
 */

const TORONTO = 'America/Toronto';

const DATE_PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: TORONTO, year: 'numeric', month: '2-digit', day: '2-digit',
});

const TIME_PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: TORONTO, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function part(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): number {
  return Number(parts.find((entry) => entry.type === type)?.value ?? 0);
}

/** Today's date in America/Toronto as YYYYMMDD. */
export function torontoDate(nowMs: number): string {
  const parts = DATE_PARTS.formatToParts(new Date(nowMs));
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${part(parts, 'year')}${pad(part(parts, 'month'))}${pad(part(parts, 'day'))}`;
}

/** YYYYMMDD to YYYY-MM-DD. */
export function isoDate(date: string): string {
  return `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
}

/** YYYY-MM-DD to YYYYMMDD. */
export function compactDate(date: string): string {
  return date.replaceAll('-', '');
}

/** Adds whole days to a YYYY-MM-DD date without involving the local zone. */
export function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return shifted.toISOString().slice(0, 10);
}

/** The Toronto UTC offset at an instant, in milliseconds. */
function torontoOffsetMs(utcMs: number): number {
  const parts = TIME_PARTS.formatToParts(new Date(utcMs));
  const asUtc = Date.UTC(
    part(parts, 'year'), part(parts, 'month') - 1, part(parts, 'day'),
    part(parts, 'hour'), part(parts, 'minute'), part(parts, 'second'),
  );
  return asUtc - utcMs;
}

/**
 * Parses a ParlVu local wall-clock string as America/Toronto time.
 * Returns null for a missing or malformed value.
 */
export function torontoWallToMs(value: string | null | undefined): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(value ?? '');
  if (!match) return null;
  const target = Date.UTC(
    Number(match[1]), Number(match[2]) - 1, Number(match[3]),
    Number(match[4]), Number(match[5]), Number(match[6] ?? 0),
  );
  // Two iterations settle the offset across a DST boundary.
  let guess = target - torontoOffsetMs(target);
  for (let index = 0; index < 2; index++) guess = target - torontoOffsetMs(guess);
  return guess;
}

/** HH:MM:SS on a player or stream clock; negative values clamp to zero. */
export function clockFromMs(ms: number): string {
  const clamped = Math.max(0, Math.floor(ms));
  const hours = Math.floor(clamped / 3_600_000);
  const minutes = Math.floor((clamped % 3_600_000) / 60_000);
  const seconds = Math.floor((clamped % 60_000) / 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

/** HH:MM in Toronto time, used for "checked" stamps. */
export function torontoClock(ms: number): string {
  const parts = TIME_PARTS.formatToParts(new Date(ms));
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(part(parts, 'hour'))}:${pad(part(parts, 'minute'))}`;
}
