import { describe, expect, it } from 'vitest';
import { dueOccurrences, matchesCron, parseCron } from '../services/pipeline-control/scheduler';

const at = (iso: string) => new Date(iso);
const occurrences = (cron: string, from: string, to: string) =>
  dueOccurrences(cron, Date.parse(from), Date.parse(to)).map(time => new Date(time).toISOString());

describe('cron matching', () => {
  it('matches weekdays, ranges and lists in UTC', () => {
    expect(matchesCron('30 17 * * SAT', at('2026-12-05T17:30:00Z'))).toBe(true);
    expect(matchesCron('30 17 * * SAT', at('2026-12-06T17:30:00Z'))).toBe(false);
    expect(matchesCron('0 1 * * MON-SAT', at('2026-12-05T01:00:00Z'))).toBe(true);
    expect(matchesCron('0 1 * * MON-SAT', at('2026-12-06T01:00:00Z'))).toBe(false);
    expect(matchesCron('15 12 * * MON-FRI', at('2026-12-04T12:15:00Z'))).toBe(true);
    expect(matchesCron('15 12 * * MON-FRI', at('2026-12-05T12:15:00Z'))).toBe(false);
    expect(matchesCron('15 15 * * *', at('2026-12-06T15:15:00Z'))).toBe(true);
  });

  it('treats Sunday as both 0 and 7', () => {
    expect(matchesCron('0 9 * * 0', at('2026-12-06T09:00:00Z'))).toBe(true);
    expect(matchesCron('0 9 * * 7', at('2026-12-06T09:00:00Z'))).toBe(true);
  });

  it('rejects a malformed expression', () => {
    expect(() => parseCron('0 1 * *')).toThrow('five fields');
    expect(() => parseCron('60 1 * * *')).toThrow('out of range');
  });
});

describe('due occurrence computation', () => {
  it('enumerates the daily coordinator once a day', () => {
    expect(occurrences('15 15 * * *', '2026-12-01T00:00:00Z', '2026-12-03T00:00:00Z'))
      .toEqual(['2026-12-01T15:15:00.000Z', '2026-12-02T15:15:00.000Z']);
  });

  it('enumerates publications batches across a week', () => {
    expect(occurrences('0 23 * * SUN', '2026-11-29T00:00:00Z', '2026-12-07T00:00:00Z'))
      .toEqual(['2026-11-29T23:00:00.000Z', '2026-12-06T23:00:00.000Z']);
  });

  it('recomputes a missed window from the registry instead of a last tick', () => {
    // Ticks missed 06:00-12:00; the next tick still sees every occurrence in the lag window.
    const now = Date.parse('2026-12-06T12:00:00Z');
    const lag = 26 * 60 * 60_000;
    expect(occurrences('15 15 * * *', new Date(now - lag).toISOString(), new Date(now + 1).toISOString()))
      .toEqual(['2026-12-05T15:15:00.000Z']);
    // The same window at 16:00 also admits today's occurrence, so nothing is lost between ticks.
    expect(occurrences('15 15 * * *', new Date(now - lag).toISOString(), '2026-12-06T16:00:00Z'))
      .toEqual(['2026-12-05T15:15:00.000Z', '2026-12-06T15:15:00.000Z']);
  });
});
