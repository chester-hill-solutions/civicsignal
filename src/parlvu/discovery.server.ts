/**
 * ParlVu live session discovery.
 *
 * Fetches the E7 list API and the E2/E8 player pages, parses them, and caches
 * each upstream response for 30 s. It never fetches a playlist or media URL
 * taken from `availableStreams`.
 */
import { readTimestampedEntry, writeTimestampedEntry, type KVNamespaceLike } from '../spine/kv-cache';
import type { ParlvuSource } from './archive.server';
import { officialPlayerUrl } from './official-url';
import { parseListEvents, parsePlayerPage, type ParlvuListEvent, type ParlvuPlayer, type ParlvuStatus, type ParlvuStream } from './parse';

export const PARLVU_ORIGIN = 'https://parlvu.parl.gc.ca';
const LIST_PATH = '/Harmony/en/api/Data/GetListViewData';
const PLAYER_PATH = '/Harmony/en/PowerBrowser/PowerBrowserV2';
/** The player page is the large one (E8 was 1.9 MB); the cap is 6 MB. */
export const PARLVU_MAX_PAGE_BYTES = 6 * 1024 * 1024;
export const PARLVU_MAX_EVENTS = 12;
export const PARLVU_CACHE_MAX_AGE_MS = 30_000;
export const PARLVU_CACHE_TTL_SECONDS = 30;

export interface DiscoveryDeps {
  fetchText?: (url: string) => Promise<string>;
  now?: () => number;
}

export type ParlvuChannelKind = 'chamber' | 'committee' | 'joint' | 'other';

/** A page/event pair ready for `parlvu_live_session`. */
export interface DiscoveredSession {
  /** The E7 list event id the player page was read for. */
  eventId: string;
  contentEntityId: string;
  eventDate: string;
  title: string;
  categoryId: string | null;
  venue: string | null;
  channelKind: ParlvuChannelKind;
  playerUrl: string;
  status: ParlvuStatus;
  mediaStartAt: string | null;
  mediaEndAt: string | null;
  scheduledStartAt: string | null;
  actualStartAt: string | null;
  actualEndAt: string | null;
  streams: ParlvuStream[];
}

export interface DiscoveryResult {
  fetchedAt: number;
  sessions: DiscoveredSession[];
  /** Upstream bytes read on this call (cache misses only), for the archive. */
  sources: ParlvuSource[];
}

interface CachedList {
  timestamp: number;
  events: ParlvuListEvent[];
}

interface CachedPage {
  timestamp: number;
  page: ParlvuPlayer;
}

const TORONTO_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit',
});

/** Today's date in America/Toronto as YYYYMMDD. */
export function torontoDate(nowMs: number): string {
  const parts = TORONTO_DATE.formatToParts(new Date(nowMs));
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('year')}${part('month')}${part('day')}`;
}

/** YYYYMMDD to YYYY-MM-DD. */
export function isoDate(date: string): string {
  return `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
}

function dateOf(value: string | null): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '');
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

export function parlvuListUrl(date: string): string {
  return `${PARLVU_ORIGIN}${LIST_PATH}?categoryId=-1&fromDate=${date}&endDate=${date}&searchTime=&searchForward=true&order=0`;
}

/**
 * Documented player-page pattern [01] §(f). The date segment matched the event
 * date in both observed URLs, but [01] marks that match unconfirmed.
 */
export function parlvuPlayerUrl(date: string, id: string): string {
  return `${PARLVU_ORIGIN}${PLAYER_PATH}/${date}/-1/${encodeURIComponent(id)}`;
}

/** Reads a response body, refusing anything over the page cap. */
async function readCappedText(response: Response, limit: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error('The ParlVu response exceeds the size limit.');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/**
 * The reader identifies itself and says what it is doing, so the publisher can
 * see exactly what this access is. It is not a crawler: the only URLs fetched
 * are the day's event list and the player page of each listed event (at most
 * `PARLVU_MAX_EVENTS`), cached for 30 s, and never a media or playlist URL.
 * The publisher's robots.txt is `Disallow: /`; that unresolved conflict is
 * recorded in docs/parlvu/05-live-operations.md, not argued away in code.
 */
export const PARLVU_USER_AGENT =
  'CivicSignal/0.1 (ParlVu meeting metadata; +https://civicsignal.chesterhillsolutions.ca/parlvu)';

export const PARLVU_REQUEST_HEADERS: Readonly<Record<string, string>> = {
  accept: 'text/html, application/json',
  'user-agent': PARLVU_USER_AGENT,
};

/**
 * A followed redirect must stay on the publisher's own host. A media host, a
 * CDN origin or any other destination is outside what was requested, so it is
 * refused instead of read.
 */
function assertPublisherResponse(response: Response): void {
  let finalUrl: URL;
  try {
    finalUrl = new URL(response.url);
  } catch {
    throw new Error('ParlVu returned an unreadable URL.');
  }
  const host = finalUrl.hostname.toLowerCase();
  if (finalUrl.protocol !== 'https:' || !(host === 'parl.gc.ca' || host.endsWith('.parl.gc.ca'))) {
    throw new Error('ParlVu redirected away from the publisher.');
  }
}

/** Production fetch: HTML or JSON only, capped, and no media URL ever. */
export async function fetchParlvuText(url: string): Promise<string> {
  const response = await fetch(url, { headers: PARLVU_REQUEST_HEADERS });
  if (!response.ok) throw new Error(`ParlVu returned ${response.status}.`);
  assertPublisherResponse(response);
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  if (!contentType.includes('text/html') && !contentType.includes('application/json')) {
    throw new Error(`ParlVu returned an unsupported content type: ${contentType || 'missing'}.`);
  }
  return readCappedText(response, PARLVU_MAX_PAGE_BYTES);
}

async function readList(fetchText: (url: string) => Promise<string>, cache: KVNamespaceLike | undefined,
  date: string, nowMs: number): Promise<{ events: ParlvuListEvent[]; source?: ParlvuSource }> {
  const key = `parlvu:v1:list:${date}`;
  const cached = await readTimestampedEntry<CachedList>(cache, key, PARLVU_CACHE_MAX_AGE_MS, 'ParlVu list');
  if (cached) return { events: cached.events };
  const url = parlvuListUrl(date);
  const body = await fetchText(url);
  const events = parseListEvents(body);
  await writeTimestampedEntry(cache, key, { timestamp: nowMs, events }, PARLVU_CACHE_TTL_SECONDS, 'ParlVu list');
  return { events, source: { kind: 'list', url, eventId: null, body, fetchedAt: nowMs } };
}

async function readPage(fetchText: (url: string) => Promise<string>, cache: KVNamespaceLike | undefined,
  date: string, id: string, nowMs: number): Promise<{ page: ParlvuPlayer | null; source?: ParlvuSource }> {
  const key = `parlvu:v1:page:${id}:${date}`;
  const cached = await readTimestampedEntry<CachedPage>(cache, key, PARLVU_CACHE_MAX_AGE_MS, 'ParlVu page');
  if (cached) return { page: cached.page };
  const url = parlvuPlayerUrl(date, id);
  let body: string;
  try {
    body = await fetchText(url);
  } catch (error) {
    console.warn(`ParlVu page ${id} could not be read:`, error);
    return { page: null };
  }
  const source: ParlvuSource = { kind: 'player', url, eventId: id, body, fetchedAt: nowMs };
  const page = parsePlayerPage(body);
  if (!page) return { page: null, source };
  await writeTimestampedEntry(cache, key, { timestamp: nowMs, page }, PARLVU_CACHE_TTL_SECONDS, 'ParlVu page');
  return { page, source };
}

/**
 * The stored player link must pass the official allowlist. The documented
 * page URL has no query key, so it fails on its own (S0 test); the list API's
 * ForeignKey [01] §(f) supplies the `?fk=` form real published links use
 * (docs/evidence/2026-11-29/house-board-publications-replay.json).
 * TODO(O1, RIGHTS-2): confirm the canonical live player URL form.
 */
function officialEventPlayerUrl(playerPageUrl: string, foreignKey: string | null): string | null {
  const direct = officialPlayerUrl(playerPageUrl);
  if (direct) return direct;
  if (!foreignKey) return null;
  const candidate = new URL(`${PARLVU_ORIGIN}${PLAYER_PATH}`);
  candidate.searchParams.set('fk', foreignKey);
  return officialPlayerUrl(candidate.href);
}

function channelKind(event: ParlvuListEvent): ParlvuChannelKind {
  // [01] §(e): the Chamber taxonomy id is 523; the location also names it.
  if (event.categoryId === '523' || /chamber/i.test(event.location ?? '')) return 'chamber';
  if (event.committeeId) return 'committee';
  // TODO(S1/S2): joint committees are not distinguishable in the list API yet;
  // the schema allows `joint`, discovery reports `other`.
  return 'other';
}

/**
 * Discovers today's sessions. `cache` is optional: without it every call is a
 * cache miss, which keeps tests deterministic.
 */
export async function discoverLiveSessions(deps: DiscoveryDeps = {}, cache?: KVNamespaceLike): Promise<DiscoveryResult> {
  const now = deps.now ?? (() => Date.now());
  const fetchedAt = now();
  const date = torontoDate(fetchedAt);
  const today = isoDate(date);
  const fetchText = deps.fetchText ?? fetchParlvuText;
  const sources: ParlvuSource[] = [];
  const list = await readList(fetchText, cache, date, fetchedAt);
  if (list.source) sources.push(list.source);
  const events = list.events;
  const sessions: DiscoveredSession[] = [];
  // The chamber sitting is the one Hansard supersedes and the one a policy
  // reader is following. On a busy day the list can hold more than the cap, so
  // the chamber is always kept and the rest fill the remaining slots in
  // scheduled order; otherwise committee meetings crowd out the House.
  const todaysEvents = events
    .filter((event) => (dateOf(event.actualStart) ?? dateOf(event.scheduledStart) ?? today) === today)
    .map((event, index) => ({ event, index }))
    .sort((a, b) => Number(channelKind(b.event) === 'chamber') - Number(channelKind(a.event) === 'chamber')
      || (a.event.scheduledStart ?? '').localeCompare(b.event.scheduledStart ?? '')
      || a.index - b.index)
    .slice(0, PARLVU_MAX_EVENTS)
    .map((entry) => entry.event);
  for (const event of todaysEvents) {
    const read = await readPage(fetchText, cache, date, event.id, fetchedAt);
    if (read.source) sources.push(read.source);
    const page = read.page;
    if (!page) continue;
    const playerUrl = officialEventPlayerUrl(parlvuPlayerUrl(date, event.id), event.foreignKey);
    if (!playerUrl) {
      console.warn(`ParlVu event ${event.id} has no player URL on the official allowlist; skipping.`);
      continue;
    }
    sessions.push({
      eventId: event.id,
      contentEntityId: page.contentEntityId,
      eventDate: dateOf(event.actualStart) ?? dateOf(event.scheduledStart) ?? today,
      title: page.title || event.title,
      categoryId: event.categoryId,
      venue: event.location ?? page.venueId ?? null,
      channelKind: channelKind(event),
      playerUrl,
      status: page.status,
      mediaStartAt: page.mediaStartTime,
      mediaEndAt: page.mediaEndTime,
      scheduledStartAt: event.scheduledStart,
      actualStartAt: event.actualStart,
      actualEndAt: event.actualEnd,
      streams: page.availableStreams,
    });
  }
  return { fetchedAt, sessions, sources };
}