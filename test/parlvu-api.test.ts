import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parlvuArchiveKey, sha256Hex } from '../src/parlvu/archive.server';
import { fetchParlvuText, PARLVU_USER_AGENT, parlvuListUrl, parlvuPlayerUrl, torontoDate } from '../src/parlvu/discovery.server';
import { officialPlayerUrl } from '../src/parlvu/official-url';
import { PARLVU_LIVE_PATH, prepareParlvu } from '../src/routes/parlvu';
import type { KVNamespaceLike } from '../src/spine/kv-cache';
import { readParlvuLiveSessions, type ParlvuLiveResponse } from '../src/parlvu/store.server';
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

function memoryBucket() {
  const objects = new Map<string, Uint8Array>();
  return {
    objects,
    async put(key: string, value: Uint8Array) { objects.set(key, new Uint8Array(value)); },
    async head(key: string) { return objects.has(key) ? {} : null; },
    async get(key: string) { return objects.get(key) ?? null; },
    async delete(keys: string[]) { for (const key of keys) objects.delete(key); },
  };
}

function memoryKv(): KVNamespaceLike {
  const entries = new Map<string, unknown>();
  return {
    async get(key) { return entries.get(key) ?? null; },
    async put(key, value) { entries.set(key, JSON.parse(value) as unknown); },
    async delete(key) { entries.delete(key); },
  };
}

function harness(options: { pages?: Record<string, string | (() => Promise<string>)>; cache?: KVNamespaceLike; list?: string;
  corpora?: ReturnType<typeof memoryBucket> } = {}) {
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
    ...(options.corpora ? { CORPORA: options.corpora } : {}),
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

  it('keeps the chamber sitting inside the 12-event cap when committees are listed first', async () => {
    const page = (id: string) => `<html><script>{"set_title":"Meeting ${id}"}</script>
      <script>var contentEntityId = '${id}'; var meetingStatus = -1;
      var availableStreams = []; settings.ceLanguages = [];</script></html>`;
    const committees = Array.from({ length: 12 }, (_, index) => String(50000 + index));
    const chamber = '46229';
    const rows = [
      ...committees.map((id, index) => ({
        Id: id, Title: `Committee Meeting ${id}`,
        ScheduledStart: `2026-12-07T${String(9 + (index % 8)).padStart(2, '0')}:00:00`,
        ActualStart: null, ActualEnd: null, EntityStatusDesc: 'Adjourned',
        Location: 'Room 1', CommitteeId: '7', CategoryId: '12', ForeignKey: `fk-${id}`,
      })),
      {
        Id: chamber, Title: 'HoC Sitting No. 180', ScheduledStart: '2026-12-07T11:00:00',
        ActualStart: '2026-12-07T11:00:56', ActualEnd: null, EntityStatusDesc: 'Live',
        Location: 'West Block - Chamber', CommitteeId: null, CategoryId: '523', ForeignKey: 'fk-chamber',
      },
    ];
    const pages: Record<string, string> = {};
    for (const id of [...committees, chamber]) pages[parlvuPlayerUrl(TODAY, id)] = page(id);
    const h = harness({ list: JSON.stringify({ Weeks: [{ ContentEntityDatas: rows }] }), pages });
    try {
      const result = await get(h.env, { fetchText: h.fetchText, now: () => NOW });
      expect(result.sessions).toHaveLength(12);
      expect(result.sessions.map((session) => session.contentEntityId)).toContain(chamber);
      // Still bounded: one list plus at most twelve player pages.
      expect(h.calls).toHaveLength(13);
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

describe('ParlVu public projection', () => {
  it('carries attribution and the official player link in every response', async () => {
    const h = harness();
    try {
      const result = await get(h.env, { fetchText: h.fetchText, now: () => NOW });
      expect(result.attribution.parlvu.url).toBe('https://parlvu.parl.gc.ca/');
      expect(result.attribution.hansard.url).toBe('https://www.ourcommons.ca/en/parliamentary-business/debates');
      expect(result.attribution.notice.en).toMatch(/until Hansard publishes/);
      expect(result.attribution.notice.fr).toMatch(/hansard officiel/);
      expect(officialPlayerUrl(result.sessions[0].playerUrl)).toBe(result.sessions[0].playerUrl);
    } finally {
      h.close();
    }
  });

  it('keeps media and playlist URLs in the store but never in the public response', async () => {
    const h = harness();
    const media = 'https://parlvuvideo02.azureedge.net/HOC230-Dante-7/WB_Chamber/VH/EN/Playlist.m3u8?DVR&ContentEntity=46229';
    try {
      await get(h.env, { fetchText: h.fetchText, now: () => NOW });
      h.sqlite.prepare('UPDATE parlvu_live_session SET streams_json = ?').run(JSON.stringify([
        { language: 'en', kind: 'video', audioOnly: false, isLive: true, tag: 'English Video', url: media },
      ]));
      // The store is the capture record and keeps the URL for its redaction window.
      expect(String((h.sqlite.prepare('SELECT streams_json FROM parlvu_live_session').get() as { streams_json: string }).streams_json))
        .toContain('Playlist.m3u8');
      const view = await readParlvuLiveSessions(h.db, EVENT_DATE, NOW + 1_000);
      expect(view.sessions[0].streams).toEqual([
        { language: 'en', kind: 'video', audioOnly: false, isLive: true, tag: 'English Video' },
      ]);
      expect(JSON.stringify(view)).not.toMatch(/m3u8|Playlist|azureedge|parlvuvideo|\.mp4|\.m4s/i);
    } finally {
      h.close();
    }
  });
});

describe('ParlVu upstream request', () => {
  it('identifies itself and refuses a redirect away from the publisher', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const page = new Response('<html>ok</html>', { status: 200, headers: { 'content-type': 'text/html' } });
    Object.defineProperty(page, 'url', { value: 'https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2/20261207/-1/46229' });
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return page;
    });
    try {
      await fetchParlvuText('https://parlvu.parl.gc.ca/Harmony/en/api/Data/GetListViewData?categoryId=-1');
      expect(calls[0]?.init?.headers).toMatchObject({ 'user-agent': PARLVU_USER_AGENT });
      expect(PARLVU_USER_AGENT).toContain('CivicSignal/0.1');
      expect(PARLVU_USER_AGENT).toContain('https://civicsignal.chesterhillsolutions.ca/parlvu');
    } finally {
      vi.unstubAllGlobals();
    }
    const media = new Response('no', { status: 200, headers: { 'content-type': 'text/html' } });
    Object.defineProperty(media, 'url', { value: 'https://parlvuvideo02.azureedge.net/a/Playlist.m3u8' });
    vi.stubGlobal('fetch', async () => media);
    try {
      await expect(fetchParlvuText('https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2/20261207/-1/46229'))
        .rejects.toThrow('redirected away from the publisher');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('ParlVu Hansard supersession', () => {
  const HANSARD_CITATION = 'https://www.ourcommons.ca/DocumentViewer/en/45-1/house/sitting-180/hansard#Int-1';

  function publish(h: ReturnType<typeof harness>, values: { corpus?: string; date?: string; id?: string } = {}) {
    h.sqlite.prepare(`INSERT INTO hansard_speeches (id, corpus_id, speaker, sitting_date, excerpt, source_url, search_text)
      VALUES (?, ?, 'Speaker', ?, 'excerpt', ?, 'excerpt')`).run(
      values.id ?? 'hansard:en:45-1-180:1', values.corpus ?? 'hansard-federal',
      values.date ?? EVENT_DATE, HANSARD_CITATION);
  }

  it('marks a chamber session superseded and carries the edition identity and citation', async () => {
    const h = harness();
    try {
      const before = await get(h.env, { fetchText: h.fetchText, now: () => NOW });
      expect(before.sessions[0]).toMatchObject({ superseded: false, hansard: null });
      publish(h);
      const after = await get(h.env, { fetchText: h.fetchText, now: () => NOW + 1_000 });
      expect(after.sessions[0]).toMatchObject({
        superseded: true,
        hansard: {
          chamber: 'house', sittingId: '45-1-180', sittingDate: EVENT_DATE, language: 'en',
          citationUrl: HANSARD_CITATION.slice(0, HANSARD_CITATION.indexOf('#')),
        },
      });
    } finally {
      h.close();
    }
  });

  it('does not supersede on another date or another corpus', async () => {
    const h = harness();
    try {
      publish(h, { date: '2026-12-06' });
      publish(h, { corpus: 'hansard-senate', id: 'senate-hansard:en:45-1-180:1' });
      const result = await get(h.env, { fetchText: h.fetchText, now: () => NOW });
      expect(result.sessions[0]).toMatchObject({ superseded: false, hansard: null });
    } finally {
      h.close();
    }
  });
});

describe('ParlVu publisher archive', () => {
  it('stores the list and player bytes by SHA-256 and does not duplicate them', async () => {
    const bucket = memoryBucket();
    const h = harness({ corpora: bucket });
    try {
      await get(h.env, { fetchText: h.fetchText, now: () => NOW });
      const encoder = new TextEncoder();
      expect([...bucket.objects.keys()].sort()).toEqual([
        parlvuArchiveKey(await sha256Hex(encoder.encode(listJson))),
        parlvuArchiveKey(await sha256Hex(encoder.encode(livePage))),
      ].sort());
      const row = h.sqlite.prepare('SELECT archive_manifest_json FROM parlvu_live_session').get() as { archive_manifest_json: string };
      const manifest = JSON.parse(row.archive_manifest_json) as Array<{ kind: string; key: string; sha256: string; eventId: string | null }>;
      expect(manifest.map(entry => entry.kind).sort()).toEqual(['list', 'player']);
      expect(manifest.every(entry => entry.key === parlvuArchiveKey(entry.sha256))).toBe(true);
      expect(manifest.find(entry => entry.kind === 'player')?.eventId).toBe('46229');
      await get(h.env, { fetchText: h.fetchText, now: () => NOW + 5_000 });
      expect(bucket.objects.size).toBe(2);
    } finally {
      h.close();
    }
  });
});

describe('ParlVu retention', () => {
  function seed(h: ReturnType<typeof harness>, row: {
    id: string; event_date: string; superseded?: boolean; last_seen_at?: number;
    streams?: unknown[]; manifest?: Array<{ key: string }>;
  }) {
    const lastSeen = row.last_seen_at ?? NOW;
    h.sqlite.prepare(`INSERT INTO parlvu_live_session
      (id, content_entity_id, event_date, title, player_url, status, streams_json,
       discovered_at, last_seen_at, updated_at, superseded_at, hansard_chamber, hansard_sitting_id,
       hansard_language, hansard_citation_url, archive_manifest_json)
      VALUES (?, ?, ?, 'Seeded', 'https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2?fk=1',
        'adjourned', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      row.id, row.id, row.event_date, row.streams ? JSON.stringify(row.streams) : null,
      lastSeen, lastSeen, lastSeen,
      row.superseded ? lastSeen : null,
      row.superseded ? 'house' : null, row.superseded ? '45-1-1' : null,
      row.superseded ? 'en' : null,
      row.superseded ? 'https://www.ourcommons.ca/DocumentViewer/en/45-1/house/sitting-1/hansard' : null,
      row.manifest ? JSON.stringify(row.manifest) : null,
    );
  }

  it('prunes superseded rows older than 21 days, keeping the boundary and every unsuperseded row', async () => {
    const bucket = memoryBucket();
    bucket.objects.set('parlvu-live/v1/shared', new Uint8Array([1]));
    bucket.objects.set('parlvu-live/v1/dead', new Uint8Array([2]));
    const h = harness({ corpora: bucket });
    try {
      // NOW is 2026-12-07 in Toronto, so the cutoff is 2026-11-16.
      seed(h, { id: 'boundary', event_date: '2026-11-16', superseded: true, manifest: [{ key: 'parlvu-live/v1/shared' }] });
      seed(h, { id: 'older', event_date: '2026-11-15', superseded: true, manifest: [{ key: 'parlvu-live/v1/shared' }, { key: 'parlvu-live/v1/dead' }] });
      seed(h, { id: 'awaiting', event_date: '2026-11-15', superseded: false });
      await get(h.env, { fetchText: h.fetchText, now: () => NOW });
      const ids = h.sqlite.prepare('SELECT id FROM parlvu_live_session ORDER BY id').all().map(row => String(row.id));
      expect(ids).toEqual([`46229:${EVENT_DATE}`, 'awaiting', 'boundary']);
      expect(bucket.objects.has('parlvu-live/v1/shared')).toBe(true);
      expect(bucket.objects.has('parlvu-live/v1/dead')).toBe(false);
    } finally {
      h.close();
    }
  });

  it('redacts media URLs from D1 after seven days but keeps the track metadata and the row', async () => {
    const h = harness();
    try {
      const streams = [{ language: 'en', kind: 'video', audioOnly: false, isLive: true, tag: 'English Video', url: 'https://example.test/Playlist.m3u8' }];
      seed(h, { id: 'media-old', event_date: '2026-11-30', last_seen_at: NOW - 8 * 86_400_000, streams });
      seed(h, { id: 'media-fresh', event_date: EVENT_DATE, last_seen_at: NOW - 60_000, streams });
      await get(h.env, { fetchText: h.fetchText, now: () => NOW });
      const read = (id: string) => JSON.parse(String((h.sqlite.prepare('SELECT streams_json FROM parlvu_live_session WHERE id = ?').get(id) as { streams_json: string }).streams_json)) as Array<Record<string, unknown>>;
      expect(read('media-old')).toEqual([{ language: 'en', kind: 'video', audioOnly: false, isLive: true, tag: 'English Video' }]);
      expect(read('media-fresh')[0]).toMatchObject({ url: 'https://example.test/Playlist.m3u8' });
      expect(h.sqlite.prepare("SELECT count(*) AS total FROM parlvu_live_session WHERE id = 'media-old'").get()).toEqual({ total: 1 });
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
        'idx_parlvu_live_session_retention',
      ]));
      const columns = h.sqlite.prepare('PRAGMA table_info(parlvu_live_session)').all().map((row) => String(row.name));
      expect(columns).toEqual([
        'id', 'content_entity_id', 'event_date', 'title', 'category_id', 'venue', 'channel_kind',
        'player_url', 'status', 'media_start_at', 'media_end_at', 'streams_json', 'clock_anchor_ms',
        'clock_anchor_wall_ms', 'clock_source', 'asr_offset_ms', 'discovered_at', 'last_seen_at', 'updated_at',
        'scheduled_start_at', 'actual_start_at', 'actual_end_at',
        'hansard_chamber', 'hansard_sitting_id', 'hansard_language', 'hansard_citation_url',
        'superseded_at', 'archive_manifest_json',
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