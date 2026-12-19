import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import houseCalendars from '../src/web/house-sitting-calendar.json';
import { readWorkspaceCalendar } from '../src/web/workspace-calendar';

const calendarSource = readFileSync(new URL('../services/home/app/routes/workspace-calendar.tsx', import.meta.url), 'utf8');

const now = new Date('2026-12-04T15:53:51Z');
const calendar = (week?: string) => readWorkspaceCalendar({ week, now });

describe('workspace calendar weeks from the published House schedule', () => {
  it('uses Ottawa civil days at the start of a winter week and across daylight saving time', () => {
    const before = readWorkspaceCalendar({ now: new Date('2026-11-30T04:59:59Z') });
    const after = readWorkspaceCalendar({ now: new Date('2026-11-30T05:00:00Z') });
    expect(before).toMatchObject({ today: '2026-11-29', start: '2026-11-23', end: '2026-11-29' });
    expect(after).toMatchObject({ today: '2026-11-30', start: '2026-11-30', end: '2026-12-06' });
    expect(readWorkspaceCalendar({ now: new Date('2027-03-15T03:59:59Z') })).toMatchObject({ today: '2027-03-14', start: '2027-03-08' });
    expect(readWorkspaceCalendar({ now: new Date('2027-03-15T04:00:00Z') })).toMatchObject({ today: '2027-03-15', start: '2027-03-15' });
  });

  it('normalizes a valid civil date to Monday, and invalid dates to the current Ottawa week', () => {
    expect(calendar('2026-12-11')).toMatchObject({ start: '2026-12-07', end: '2026-12-13', previous: '2026-11-30', next: '2026-12-14' });
    for (const bad of ['', '2026-02-30', '2026-12-01extra', '2026-4-22', '2000-00-01', '9999-12-01']) {
      expect(calendar(bad).start).toBe('2026-11-30');
    }
    expect(calendar('1900-01-01').previous).toBeNull();
    expect(calendar('2100-12-31').next).toBeNull();
  });

  it('keeps scheduled dates, adjournment tabling and verified quiet weeks distinct', () => {
    expect(calendar().days.map(day => day.house)).toEqual([...Array(5).fill('scheduled'), 'not-scheduled', 'not-scheduled']);
    expect(calendar('2026-12-16').days.filter(day => day.house !== 'not-scheduled')).toEqual([{ date: '2026-12-16', house: 'tabling' }]);
    expect(calendar('2026-12-24').days.every(day => day.house === 'not-scheduled')).toBe(true);
    expect(calendar('2027-01-27').days.filter(day => day.house === 'scheduled').map(day => day.date))
      .toEqual(['2027-01-25', '2027-01-26', '2027-01-27', '2027-01-28', '2027-01-29']);
  });

  it('retains each source year in a cross-year week and marks unsupported dates unavailable', () => {
    const twoYears = readWorkspaceCalendar({ week: '2027-01-01', now, language: 'fr' });
    expect(twoYears.houseSources).toEqual([2026, 2027].map(year => ({ year, verifiedAt: houseCalendars.find(source => source.year === year)?.verifiedAt,
      url: `https://www.noscommunes.ca/fr/calendrier-des-seances/${year}` })));
    expect(twoYears.senateSource.url).toBe('https://sencanada.ca/fr/calendrier/');
    expect(twoYears.houseIndexUrl).toBe('https://www.noscommunes.ca/fr/calendrier-des-seances');
    const partiallyPublished = calendar('2027-12-27');
    expect(partiallyPublished.days.slice(0, 5).every(day => day.house === 'not-scheduled')).toBe(true);
    expect(partiallyPublished.days.slice(5)).toEqual([{ date: '2028-01-01', house: 'unavailable' }, { date: '2028-01-02', house: 'unavailable' }]);
    const unavailable = calendar('2028-02-29');
    expect(unavailable.days.every(day => day.house === 'unavailable')).toBe(true);
    expect(unavailable.houseSources).toEqual([]);
    expect(unavailable.senateSource.url).toBe('https://sencanada.ca/en/calendar/');
    expect(unavailable.houseIndexUrl).toBe('https://www.ourcommons.ca/en/sitting-calendar');
  });

  it('keeps week, date and live status primary and moves source coverage into a quiet disclosure', () => {
    expect(calendarSource).toContain('<details className="workspace-calendar-coverage">');
    expect(calendarSource).toContain('<summary>{t.coverage}</summary>');
    expect(calendarSource).not.toContain('workspace-surface-description');
    expect(calendarSource).toContain('className="workspace-calendar-status"');
    expect(calendarSource).toContain('className="workspace-calendar-live-head"');
    expect(calendarSource).toContain('className="workspace-calendar-live-links"');
    // Preserved controls and states: week nav, today, live retry, loading, error/denied.
    expect(calendarSource).toContain('aria-label={t.weeks}');
    expect(calendarSource).toContain('aria-current={today ? \'date\' : undefined}');
    expect(calendarSource).toContain('id="calendar-live-timezone"');
    expect(calendarSource).toContain('aria-describedby="calendar-live-timezone"');
    expect(calendarSource).toContain('aria-label={t.retryLive}');
    expect(calendarSource).toContain('{loading && <p className="workspace-calendar-loading" role="status">{t.loading}</p>}');
    expect(calendarSource).toContain('export function ErrorBoundary');
  });

  it('preserves the counted, disjoint date sets and source hashes of both language editions', () => {
    expect(houseCalendars.map(({ year, sitting, tabling }) => [year, sitting.length, tabling.length]))
      .toEqual(expect.arrayContaining([[2026, 112, 8], [2027, 128, 5]]));
    for (const { year, sitting, tabling, sha256, verifiedAt } of houseCalendars) {
      expect(verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u);
      expect(Object.values(sha256).every(hash => /^[a-f0-9]{64}$/u.test(hash))).toBe(true);
      const days = [...sitting, ...tabling];
      expect(new Set(days).size).toBe(days.length);
      expect(days.every(day => day.startsWith(`${year}-`))).toBe(true);
    }
  });
});
