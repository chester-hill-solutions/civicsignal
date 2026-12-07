import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parlvuListUrl, parlvuPlayerUrl, torontoDate } from '../src/parlvu/discovery.server';
import { officialPlayerUrl } from '../src/parlvu/official-url';
import { PARLVU_LIVE_PATH, prepareParlvu } from '../src/routes/parlvu';
import type { KVNamespaceLike } from '../src/spine/kv-cache';
import type { ParlvuLiveResponse } from '../src/parlvu/store.server';
import type { Env } from '../src/types';
import { testD1 } from './helpers/d1';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/parlvu/${name}`, import.meta.url), 'utf8');
const livePage = fixture('player-live.html');
const archivePage = fixture('player-archive.html');
const listJson = fixture('list.json');

// A fixed clock: 2026-12-07 12:00 in America/Toronto.
const NOW = Date.parse('2026-12-07T17:00:00Z');
const TODAY = torontoDate(NOW);
const EVENT_DATE = '2026-12-07';
const LIST_URL = parlvuListUrl(TODAY);
const PAGE_URL = parlvuPlayerUrl(TODAY, '46229');
const ROUTE = new URL(`https://api.local${PARLVU_LIVE_PATH}`);

afterEach(() => vi.useRealTimers());

function memoryKv(): KVNamespaceLike {
  const entries = new Map<string, unknown>();
  return {
    async get(key) { return entries.get(key) ?? null; },
    async put(key, value) { entries.set(key, JSON.parse(value) as unknown); },
    async delete(key) { entries.delete(key); },
  };
}

function harness(options: { pages?: Record<string, string | (() => Promise<string>)>; cache?: KVNamespaceLike; list?: string } = {}) {
  const state = testD1();
  const calls: string[] = [];
  const pages = options.pages ?? { [PAGE_URL]: livePage };
  const fetchText = async (url: string): Promise<string> => {
    calls.push(url);
    if (url === LIST_URL) return options.list ?? listJson;
    const page = pages[url];
    if (page === undefined) throw new Error(`Unexpected ParlVu fetch: ${url}`);
    return typeof page === 'function' ? page() : page;
  };
  const env = {
    PARLVU_PREVIEW: 'on',
    CIVIC_DB: state.db,
    ...(options.cache ? { CIVIC_CACHE: options.cache } : {}),
  } as unknown as Env;
  return { ...state, env, calls, fetchText };
}

async function get(env: Env, deps: { fetchText?: (url: string) => Promise<string>; now?: () => number }) {
  const prepared = prepareParlvu(ROUTE, deps);
  if (!prepared) throw new Error('Expected the ParlVu live route.');
  return await prepared(env)() as ParlvuLiveResponse;
}

function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('Expected the call to throw.');
}

describe('ParlVu live route gate', () => {
  it('is 501 while PARLVU_PREVIEW is off', () => {
    expect(thrown(() => prepareParlvu(ROUTE)?.({} as Env)))
      .toMatchObject({ code: 'UNSUPPORTED_COVERAGE', status: 501 });
  });

  it('is 503 without CIVIC_DB', () => {
    expect(thrown(() => prepareParlvu(ROUTE)?.({ PARLVU_PREVIEW: 'on' } as Env)))
      .toMatchObject({ code: 'RETRIEVAL_UNAVAILABLE', status: 503 });
  });

  it('matches only the exact path with no query', () => {
    expect(prepareParlvu(ROUTE)).toBeDefined();
    expect(prepareParlvu(new URL(`${ROUTE.href}?x=1`))).toBeUndefined();
    expect(prepareParlvu(new URL(`${ROUTE.href}/extra`))).toBeUndefined();
  });
});

describe('ParlVu live discovery', () => {
  it('discovers and stores one live session', async () => {
    const h = harness();
    try {
      const result = await get(h.env, { fetchText: h.fetchText, now: () => NOW });
      expect(result.fetchedAt).toBe(NOW);
      expect(result.sessions).toHaveLength(1);
      const session = result.sessions[0];
      expect(session).toMatchObject({
        id: `46229:${EVENT_DATE}`,
        contentEntityId: '46229',
        eventDate: EVENT_DATE,
        title: 'HoC Sitting No. 180',
        venue: 'West Block - Chamber',
        channelKind: 'chamber',
        status: 'live',
        live: true,
        stale: false,
        mediaStartAt: '2026-12-07T11:00:56',
        mediaEndAt: null,
        scheduledStartAt: '2026-12-07T11:00:00',
        actualStartAt: '2026-12-07T11:00:56',
        actualEndAt: null,
        lastSeenAt: NOW,
      });
      expect(session.playerUrl).toBe('https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2?fk=13721525');
      expect(officialPlayerUrl(session.playerUrl)).toBe(session.playerUrl);
      expect(session.streams).toContainEqual({
        language: 'en', kind: 'audio', audioOnly: true, isLive: true, tag: 'English Audio',
      });
      expect(session.streams.every((stream) => !('url' in stream))).toBe(true);

      const row = h.sqlite.prepare('SELECT * FROM parlvu_live_session').get() as Record<string, unknown>;
      expect(row).toMatchObject({
        id: `46229:${EVENT_DATE}`,
        content_entity_id: '46229',
        event_date: EVENT_DATE,
        status: 'live',
        channel_kind: 'chamber',
        player_url: session.playerUrl,
        scheduled_start_at: '2026-12-07T11:00:00',
        actual_start_at: '2026-12-07T11:00:56',
        actual_end_at: null,
        clock_anchor_ms: null,
        clock_anchor_wall_ms: null,
        clock_source: null,
        asr_offset_ms: 0,
        discovered_at: NOW,
        last_seen_at: NOW,
        updated_at: NOW,
      });
      // Playlist URLs are stored as data but never fetched.
      expect(String(row.streams_json)).toContain('Playlist.m3u8');
    } finally {
      h.close();
    }
  });

  it('stores and returns the list event scheduled and actual times, including an actual end', async () => {
    const endedList = listJson.replace('"ActualEnd": null', '"ActualEnd": "2026-12-07T13:05:00"');
    const h = harness({ list: endedList });
    try {
      const result = await get(h.env, { fetchText: h.fetchText, now: () => NOW });
      expect(result.sessions[0]).toMatchObject({
        scheduledStartAt: '2026-12-07T11:00:00',
        actualStartAt: '2026-12-07T11:00:56',
        actualEndAt: '2026-12-07T13:05:00',
      });
      expect(h.sqlite.prepare('SELECT scheduled_start_at, actual_start_at, actual_end_at FROM parlvu_live_session').get()).toEqual({
        scheduled_start_at: '2026-12-07T11:00:00',
        actual_start_at: '2026-12-07T11:00:56',
        actual_end_at: '2026-12-07T13:05:00',
      });
    } finally {
      h.close();
    }
  });

  it('stops reporting live once the page signal is over a minute old', async () => {
    const h = harness();
    try {
      await get(h.env, { fetchText: h.fetchText, now: () => NOW });
      const later = async (url: string) => {
        if (url === LIST_URL) return listJson;
        throw new Error('The player page is no longer available.');
      };
      const result = await get(h.env, { fetchText: later, now: () => NOW + 61_000 });
      expect(result.sessions[0]).toMatchObject({ status: 'live', live: false, stale: true, lastSeenAt: NOW });
    } finally {
      h.close();
    }
  });

  it('never records a media or playlist URL', async () => {
    const h = harness();
    try {
      await get(h.env, { fetchText: h.fetchText, now: () => NOW });
      expect(h.calls).toEqual([LIST_URL, PAGE_URL]);
      for (const url of h.calls) {
        expect(url).not.toMatch(/\.(m3u8|ts|aac|mp4|m4s)(\?|$)/);
        expect(new URL(url).hostname.endsWith('parl.gc.ca')).toBe(true);
      }
    } finally {
      h.close();
    }
  });

  it('fetches upstream once for two calls within 30 s when the cache is bound', async () => {
    vi.useFakeTimers({ now: NOW });
    const h = harness({ cache: memoryKv() });
    try {
      await get(h.env, { fetchText: h.fetchText, now: () => NOW });
      vi.setSystemTime(NOW + 20_000);
      await get(h.env, { fetchText: h.fetchText, now: () => NOW + 20_000 });
      expect(h.calls).toEqual([LIST_URL, PAGE_URL]);
    } finally {
      h.close();
    }
  });

  it('upserts two discoveries into one row', async () => {
    const h = harness();
    try {
      await get(h.env, { fetchText: h.fetchText, now: () => NOW });
      await get(h.env, { fetchText: h.fetchText, now: () => NOW + 5_000 });
      const count = h.sqlite.prepare('SELECT count(*) AS total FROM parlvu_live_session').get() as { total: number };
      expect(count.total).toBe(1);
      expect(h.sqlite.prepare('SELECT discovered_at, last_seen_at, updated_at FROM parlvu_live_session').get())
        .toEqual({ discovered_at: NOW, last_seen_at: NOW + 5_000, updated_at: NOW + 5_000 });
    } finally {
      h.close();
    }
  });
});

describe('migration 0014', () => {
  it('applies on a fresh database with the documented columns, indexes and constraints', () => {
    const h = testD1();
    try {
      const names = h.sqlite.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','index')").all()
        .map((row) => String(row.name));
      expect(names).toEqual(expect.arrayContaining([
        'parlvu_live_session',
        'idx_parlvu_live_session_status_seen',
        'idx_parlvu_live_session_event_date',
      ]));
      const columns = h.sqlite.prepare('PRAGMA table_info(parlvu_live_session)').all().map((row) => String(row.name));
      expect(columns).toEqual([
        'id', 'content_entity_id', 'event_date', 'title', 'category_id', 'venue', 'channel_kind',
        'player_url', 'status', 'media_start_at', 'media_end_at', 'streams_json', 'clock_anchor_ms',
        'clock_anchor_wall_ms', 'clock_source', 'asr_offset_ms', 'discovered_at', 'last_seen_at', 'updated_at',
        'scheduled_start_at', 'actual_start_at', 'actual_end_at',
      ]);
      const insert = (id: string, status: string) => h.sqlite.prepare(`INSERT INTO parlvu_live_session
        (id, content_entity_id, event_date, title, player_url, status, discovered_at, last_seen_at, updated_at)
        VALUES (?, '46229', '2026-12-07', 'HoC Sitting No. 180',
          'https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2?fk=1', ?, 0, 0, 0)`).run(id, status);
      expect(() => insert('bad', 'bogus')).toThrow();
      insert('one', 'live');
      expect(() => insert('two', 'live')).toThrow();
      expect(h.sqlite.prepare('SELECT asr_offset_ms FROM parlvu_live_session').get()).toEqual({ asr_offset_ms: 0 });
    } finally {
      h.close();
    }
  });
});