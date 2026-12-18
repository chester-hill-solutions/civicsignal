/**
 * Sitting-hours gating and discovery for the owner-side schedule.
 *
 * The cron fires only on weekdays in the sitting band; `inSittingWindow` makes
 * the final decision in America/Toronto so a UTC cron cannot drift across the
 * window. Discovery reads ParlVu itself: the list API first, the home page as
 * the fallback, because on 2026-12-09 the list answered `{"Weeks":[]}` while
 * the home page carried the day's sittings.
 */
import { parseListEvents, type ParlvuListEvent } from '../../src/parlvu/parse';
import { PARLVU_HEADERS, torontoLocalEpoch } from './capture';

export type EventKind = 'chamber' | 'question-period' | 'committee';

export interface EventRef {
  id: string;
  title: string;
  kind: EventKind;
  location: string | null;
}

const TORONTO_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Toronto', hour12: false, weekday: 'short',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});

export function torontoClock(now: number): { weekday: string; hour: number; minute: number; date: string } {
  const parts = TORONTO_PARTS.formatToParts(new Date(now));
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
  return {
    weekday: get('weekday'),
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
    date: `${get('year')}-${get('month')}-${get('day')}`,
  };
}

/** Sitting capture band: 08:30 to 20:30 in Toronto, Monday to Friday. */
export const SITTING_OPEN_MINUTES = 8 * 60 + 30;
export const SITTING_CLOSE_MINUTES = 20 * 60 + 30;

export function inSittingWindow(now: number): boolean {
  const clock = torontoClock(now);
  if (clock.weekday === 'Sat' || clock.weekday === 'Sun') return false;
  const minutes = clock.hour * 60 + clock.minute;
  return minutes >= SITTING_OPEN_MINUTES && minutes <= SITTING_CLOSE_MINUTES;
}

export function sittingClosesAt(now: number): number {
  const clock = torontoClock(now);
  return torontoLocalEpoch(`${clock.date}T20:30:00`);
}

export function classify(title: string): EventKind {
  if (/^HoC Sitting No\./iu.test(title)) return 'chamber';
  if (/^Question Period for HoC Sitting/iu.test(title)) return 'question-period';
  return 'committee';
}

const HOME_LINK = /href="\/Harmony\/(?:en|fr)\/PowerBrowser\/PowerBrowserV2\/(\d{8})\/-1\/(\d+)"[^>]*title="([^"]*)"/gu;

function decode(value: string): string {
  return value.replaceAll('&amp;', '&').replaceAll('&#39;', "'").replaceAll('&quot;', '"');
}

/** Parses today's event links from the ParlVu home page. */
export function parseHomeEvents(html: string, date: string): EventRef[] {
  const day = date.replaceAll('-', '');
  const seen = new Set<string>();
  const events: EventRef[] = [];
  for (const match of html.matchAll(HOME_LINK)) {
    const [, linkDay, id, rawTitle] = match;
    if (linkDay !== day || seen.has(id)) continue;
    const title = decode(rawTitle).trim();
    if (!title) continue;
    seen.add(id);
    events.push({ id, title, kind: classify(title), location: null });
  }
  return events;
}

export function fromList(events: ParlvuListEvent[]): EventRef[] {
  return events.map((event) => ({
    id: event.id,
    title: event.title,
    kind: classify(event.title),
    location: event.location,
  }));
}

function listUrl(date: string): string {
  const day = date.replaceAll('-', '');
  return `https://parlvu.parl.gc.ca/Harmony/en/api/Data/GetListViewData?categoryId=-1&fromDate=${day}&endDate=${day}&searchTime=&searchForward=true&order=0`;
}

export async function fetchTodayEvents(fetchImpl: typeof fetch, date: string): Promise<{ events: EventRef[]; source: 'list' | 'home' }> {
  try {
    const response = await fetchImpl(listUrl(date), { headers: PARLVU_HEADERS });
    if (response.ok) {
      const events = fromList(parseListEvents(await response.text()));
      if (events.length) return { events, source: 'list' };
    }
  } catch {
    // Fall through to the home page.
  }
  const home = await fetchImpl('https://parlvu.parl.gc.ca/Harmony/en', { headers: PARLVU_HEADERS });
  if (!home.ok) throw new Error(`ParlVu home page answered ${home.status}.`);
  return { events: parseHomeEvents(await home.text(), date), source: 'home' };
}

/** Chamber, then Question Period, then committees. */
export function captureOrder(events: EventRef[]): EventRef[] {
  const rank: Record<EventKind, number> = { chamber: 0, 'question-period': 1, committee: 2 };
  return [...events].sort((a, b) => rank[a.kind] - rank[b.kind] || a.id.localeCompare(b.id));
}