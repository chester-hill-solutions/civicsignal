import houseCalendars from './house-sitting-calendar.json';

type Language = 'en' | 'fr';
export type HouseCalendarStatus = 'scheduled' | 'tabling' | 'not-scheduled' | 'unavailable';
export type CalendarDay = { date: string; house: HouseCalendarStatus };
export type HouseCalendarSource = { year: number; url: string; verifiedAt: string };
export type CalendarWeek = {
  start: string; end: string; today: string; previous: string | null; next: string | null;
  days: CalendarDay[]; houseSources: HouseCalendarSource[]; houseIndexUrl: string; senateSource: { url: string };
};

const millisecondsPerDay = 86_400_000;
const firstMonday = '1900-01-01';
const lastMonday = '2100-12-27';
const ottawaDate = new Intl.DateTimeFormat('en-CA', {
  year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'America/Toronto', calendar: 'gregory', numberingSystem: 'latn',
});
const houseSchedules = new Map(houseCalendars.map(calendar => [calendar.year, {
  verifiedAt: calendar.verifiedAt, sitting: new Set(calendar.sitting), tabling: new Set(calendar.tabling),
}]));

function isoDate(milliseconds: number) {
  return new Date(milliseconds).toISOString().slice(0, 10);
}

function midnight(value: string) {
  return Date.parse(`${value}T00:00:00Z`);
}

function monday(date: string) {
  const value = midnight(date);
  const daysSinceMonday = (new Date(value).getUTCDay() + 6) % 7;
  return isoDate(value - daysSinceMonday * millisecondsPerDay);
}

function isDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const parsed = midnight(value);
  return Number.isFinite(parsed) && isoDate(parsed) === value;
}

function houseStatus(date: string): HouseCalendarStatus {
  const schedule = houseSchedules.get(Number(date.slice(0, 4)));
  if (!schedule) return 'unavailable';
  if (schedule.sitting.has(date)) return 'scheduled';
  return schedule.tabling.has(date) ? 'tabling' : 'not-scheduled';
}

function houseSource(year: number, houseIndexUrl: string): HouseCalendarSource[] {
  const schedule = houseSchedules.get(year);
  if (!schedule) return [];
  return [{ year, url: `${houseIndexUrl}/${year}`, verifiedAt: schedule.verifiedAt }];
}

export function readWorkspaceCalendar({ week, now = new Date(), language = 'en' }: {
  week?: string | null; now?: Date; language?: Language;
} = {}): CalendarWeek {
  const parts = Object.fromEntries(ottawaDate.formatToParts(now).map(part => [part.type, part.value]));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const requested = week && isDate(week) ? monday(week) : monday(today);
  const start = requested >= firstMonday && requested <= lastMonday ? requested : monday(today);
  const startAt = midnight(start);
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = isoDate(startAt + index * millisecondsPerDay);
    return { date, house: houseStatus(date) };
  });
  const end = isoDate(startAt + 6 * millisecondsPerDay);
  const years = [...new Set([Number(start.slice(0, 4)), Number(end.slice(0, 4))])];
  const houseIndexUrl = language === 'fr' ? 'https://www.noscommunes.ca/fr/calendrier-des-seances' : 'https://www.ourcommons.ca/en/sitting-calendar';
  return { start, end, today, days,
    previous: start > firstMonday ? isoDate(startAt - 7 * millisecondsPerDay) : null,
    next: start < lastMonday ? isoDate(startAt + 7 * millisecondsPerDay) : null,
    houseSources: years.flatMap(year => houseSource(year, houseIndexUrl)), houseIndexUrl,
    senateSource: { url: language === 'fr' ? 'https://sencanada.ca/fr/calendrier/' : 'https://sencanada.ca/en/calendar/' },
  };
}
