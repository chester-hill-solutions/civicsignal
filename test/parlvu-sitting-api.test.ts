import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { prepareParlvuSitting } from '../src/routes/parlvu';
import { compactDate, isoDate, torontoDate } from '../src/parlvu/time';
import type { Env } from '../src/types';
import { testD1 } from './helpers/d1';

// 2026-12-09 14:20 America/Toronto (EST).
const NOW = Date.parse('2026-12-09T19:20:00Z');
const TODAY = isoDate(torontoDate(NOW));
const EVENT = '46300';
const RUN = `${EVENT}:${TODAY}:fl`;
const PLAYER = 'https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2?fk=13721525';
const CITATION = 'https://www.ourcommons.ca/DocumentViewer/en/45-1/house/sitting-181/hansard#Int-1';

// The capture service owns this schema. The fixture is its shape, clearly
// marked as a fixture; the test never talks to the capture service.
const CAPTIONS_SCHEMA = readFileSync(new URL('./fixtures/parlvu/captions-capture-schema.sql', import.meta.url), 'utf8');

function harness() {
  const civic = testD1();
  const captions = testD1({ schema: CAPTIONS_SCHEMA });
  return {
    civic, captions,
    close: () => { civic.close(); captions.close(); },
  };
}

function envFor(civic: D1Database, captions?: D1Database): Env {
  return {
    PARLVU_PREVIEW: 'on',
    CIVIC_DB: civic,
    ...(captions ? { CAPTIONS_DB: captions } : {}),
  } as unknown as Env;
}

function seedSession(sqlite: ReturnType<typeof harness>['civic']['sqlite'], overrides: {
  id?: string; eventId?: string; status?: string; title?: string;
  mediaStartAt?: string; actualStartAt?: string; actualEndAt?: string | null; lastSeenAt?: number;
} = {}) {
  const eventId = overrides.eventId ?? EVENT;
  const mediaStartAt = overrides.mediaStartAt ?? '2026-12-09T14:00:00';
  sqlite.prepare(`INSERT INTO parlvu_live_session
    (id, content_entity_id, event_date, title, channel_kind, player_url, status, media_start_at,
     actual_start_at, actual_end_at, discovered_at, last_seen_at, updated_at)
    VALUES (?, ?, ?, ?, 'chamber', ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    overrides.id ?? `${eventId}:${TODAY}`, eventId, TODAY, overrides.title ?? 'HoC Sitting No. 181',
    PLAYER, overrides.status ?? 'live', mediaStartAt, overrides.actualStartAt ?? mediaStartAt,
    overrides.actualEndAt ?? null, NOW, overrides.lastSeenAt ?? NOW, NOW,
  );
}

function seedRun(sqlite: ReturnType<typeof harness>['captions']['sqlite'], values: {
  status?: string; mode?: string; publishedThroughMs?: number; audioMs?: number; segments?: number;
  mediaStartAt?: string; firstPublishedAt?: number; endedAt?: number | null;
} = {}) {
  sqlite.prepare(`INSERT INTO caption_run
    (id, content_entity_id, event_date, title, track, mode, player_url, playlist_url,
     media_start_at, pre_roll_ms, model, status, audio_ms, speech_ms, segments,
     first_published_at, published_through_ms, updated_at, ended_at)
    VALUES (?, ?, ?, 'HoC Sitting No. 181', 'fl', ?, ?, 'https://example.test/playlist.m3u8',
      ?, 0, '@cf/openai/whisper', ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    RUN, EVENT, TODAY, values.mode ?? 'live', PLAYER, values.mediaStartAt ?? '2026-12-09T14:00:00',
    values.status ?? 'running', values.audioMs ?? 0, values.audioMs ?? 0, values.segments ?? 0,
    values.firstPublishedAt ?? NOW - 10_000, values.publishedThroughMs ?? 0, NOW, values.endedAt ?? null,
  );
}

function seedSegment(sqlite: ReturnType<typeof harness>['captions']['sqlite'], values: {
  seq: number; startMs: number; endMs: number; text: string; publishedAt?: number;
}) {
  sqlite.prepare(`INSERT INTO caption_segment
    (id, run_id, sequence, source_start_ms, source_end_ms, start_ms, end_ms, language, text,
     audio_sha256, model, avg_logprob, no_speech_prob, observed_at, published_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'en', ?, ?, '@cf/openai/whisper', -0.2, 0.01, ?, ?)`).run(
    `${RUN}:${values.seq}`, RUN, values.seq, values.startMs, values.endMs, values.startMs, values.endMs,
    values.text, `sha-${values.seq}`, values.publishedAt ?? NOW - 10_000, values.publishedAt ?? NOW - 10_000,
  );
}

function route(target = 'today', query = '') {
  return new URL(`https://api.local/api/parlvu/sitting/${target}${query}`);
}

async function call(env: Env, target = 'today', query = '', headers: Record<string, string> = {}, deps = {}) {
  const url = route(target, query);
  const handler = prepareParlvuSitting(url, { now: () => NOW, ...deps });
  if (!handler) throw new Error('Expected the sitting route to match.');
  return handler(env, new Request(url, { headers }));
}

describe('sitting answer endpoint (capture-service fixture)', () => {
  it('answers live with ordered passages, a timestamp seek and growing coverage', async () => {
    const h = harness();
    try {
      seedSession(h.civic.sqlite);
      seedRun(h.captions.sqlite, { publishedThroughMs: 1_140_000, audioMs: 1_200_000, segments: 2 });
      seedSegment(h.captions.sqlite, { seq: 1, startMs: 900_000, endMs: 960_000,
        text: 'Does the minister agree that the housing program is failing the families it was meant to serve?' });
      seedSegment(h.captions.sqlite, { seq: 2, startMs: 1_100_000, endMs: 1_140_000,
        text: 'The government has introduced a bill to require a report on affordability and social housing across Canada.' });
      const response = await call(envFor(h.civic.db, h.captions.db));
      expect(response.status).toBe(200);
      const etag = response.headers.get('etag');
      expect(etag).toMatch(/^W\//);
      const body = await response.json() as any;
      expect(body).toMatchObject({
        date: TODAY,
        resolvedFrom: 'today',
        state: 'live',
        sittingNumber: 181,
        chamber: 'house',
        record: { authority: 'parlvu' },
        captions: { unavailable: false },
      });
      expect(body.behindSeconds).toBe(60);
      expect(body.coverage.partial).toBe(true);
      expect(body.coverage.complete).toBe(false);
      expect(body.coverage.transcribedSeconds).toBe(1140);
      expect(body.liveEdge).toMatchObject({ ms: 1_140_000 });
      expect(body.highlights.length).toBeGreaterThan(0);
      expect(body.highlights.every((highlight: { transcript: string }) => highlight.transcript === 'asr')).toBe(true);
      expect(body.highlights[0]).toMatchObject({ rank: 1, source: 'parlvu' });
      expect(body.highlights[0].seekUrl).toContain('#t=900');
      expect(body.highlights[0].startClock).toBe('00:15:00');
      expect(body.highlights[0].text).toContain('housing program');
      expect(body.notices.en).toContain('partial transcript');
      expect(body.summary).toBeUndefined();
    } finally {
      h.close();
    }
  });

  it('returns 304 for an unchanged ETag and 304 after a bounded wait', async () => {
    const h = harness();
    try {
      seedSession(h.civic.sqlite);
      seedRun(h.captions.sqlite, { publishedThroughMs: 960_000, audioMs: 60_000, segments: 1 });
      seedSegment(h.captions.sqlite, { seq: 1, startMs: 900_000, endMs: 960_000,
        text: 'A substantive passage about the housing program and the cost of rents in Canada.' });
      const first = await call(envFor(h.civic.db, h.captions.db));
      const etag = first.headers.get('etag') ?? '';
      const revalidated = await call(envFor(h.civic.db, h.captions.db), 'today', '', { 'If-None-Match': etag });
      expect(revalidated.status).toBe(304);
      expect(revalidated.headers.get('etag')).toBe(etag);
      const waited = await call(envFor(h.civic.db, h.captions.db), 'today', '?wait=1');
      expect(waited.status).toBe(304);
    } finally {
      h.close();
    }
  });

  it('is append-only: a new passage changes the ETag but never rewrites an existing one', async () => {
    const h = harness();
    try {
      seedSession(h.civic.sqlite);
      seedRun(h.captions.sqlite, { publishedThroughMs: 960_000, audioMs: 60_000, segments: 1 });
      seedSegment(h.captions.sqlite, { seq: 1, startMs: 900_000, endMs: 960_000,
        text: 'The first substantive passage about the housing program and the cost of rents.' });
      const first = await call(envFor(h.civic.db, h.captions.db));
      const firstEtag = first.headers.get('etag');
      const firstBody = await first.json() as any;
      seedSegment(h.captions.sqlite, { seq: 2, startMs: 1_200_000, endMs: 1_260_000,
        text: 'A second substantive passage about the minister, the budget and housing affordability.', publishedAt: NOW - 5_000 });
      h.captions.sqlite.prepare(`UPDATE caption_run SET published_through_ms = 1260000, audio_ms = 120000,
        segments = 2, updated_at = ? WHERE id = ?`).run(NOW, RUN);
      const second = await call(envFor(h.civic.db, h.captions.db));
      const secondEtag = second.headers.get('etag');
      const secondBody = await second.json() as any;
      expect(secondEtag).not.toBe(firstEtag);
      const before = new Map(firstBody.highlights.map((highlight: any) => [highlight.id, highlight]));
      for (const highlight of secondBody.highlights) {
        const previous = before.get(highlight.id) as any;
        if (!previous) continue;
        expect(highlight.text).toBe(previous.text);
        expect(highlight.startMs).toBe(previous.startMs);
        expect(highlight.endMs).toBe(previous.endMs);
      }
    } finally {
      h.close();
    }
  });

  it('states partial coverage after adjournment, not a complete record', async () => {
    const h = harness();
    try {
      seedSession(h.civic.sqlite, { status: 'adjourned', actualEndAt: '2026-12-09T15:00:00' });
      seedRun(h.captions.sqlite, { status: 'complete', publishedThroughMs: 600_000, audioMs: 600_000, segments: 1,
        endedAt: NOW - 60_000 });
      seedSegment(h.captions.sqlite, { seq: 1, startMs: 0, endMs: 600_000,
        text: 'Ten minutes of a much longer sitting, transcribed for the test.' });
      const response = await call(envFor(h.civic.db, h.captions.db));
      const body = await response.json() as any;
      expect(body.state).toBe('ended-awaiting-hansard');
      expect(body.behindSeconds).toBeNull();
      expect(body.coverage.transcribedSeconds).toBe(600);
      expect(body.coverage.audioSeconds).toBe(3600);
      expect(body.coverage.percent).toBeCloseTo(1 / 6, 5);
      expect(body.coverage.complete).toBe(false);
      expect(body.coverage.partial).toBe(true);
      expect(body.notices.en).toContain('only record so far');
    } finally {
      h.close();
    }
  });

  it('reports the published edge against the sitting audio, not the capture total', async () => {
    const h = harness();
    try {
      // The 2026-12-13 UAT sitting: the capture run transcribed 5:24:08 but the
      // transcript ends at 3:04:48, inside a 3:05:46 sitting window.
      seedSession(h.civic.sqlite, { status: 'adjourned', actualEndAt: '2026-12-09T17:05:46' });
      seedRun(h.captions.sqlite, { status: 'complete', publishedThroughMs: 11_088_210, audioMs: 19_424_860,
        segments: 2, endedAt: NOW - 60_000 });
      seedSegment(h.captions.sqlite, { seq: 1, startMs: 0, endMs: 11_000_000,
        text: 'A long passage from the sitting, transcribed by the capture service.' });
      seedSegment(h.captions.sqlite, { seq: 2, startMs: 11_000_000, endMs: 11_088_210, text: 'Thank you.' });
      const response = await call(envFor(h.civic.db, h.captions.db));
      const body = await response.json() as any;
      expect(body.state).toBe('ended-awaiting-hansard');
      expect(body.coverage.transcribedMs).toBe(11_088_210);
      expect(body.coverage.audioMs).toBe(11_146_000);
      expect(body.coverage.percent).toBeCloseTo(11_088_210 / 11_146_000, 8);
      expect(body.coverage.complete).toBe(false);
      expect(body.coverage.partial).toBe(true);
      expect(body.coverage.transcribedToMs).toBe(11_088_210);
      expect(body.coverage.transcribedToClock).toBe('03:04:48');
    } finally {
      h.close();
    }
  });

  it('is complete when the published edge reaches the sitting audio', async () => {
    const h = harness();
    try {
      seedSession(h.civic.sqlite, { status: 'adjourned', actualEndAt: '2026-12-09T17:05:46' });
      seedRun(h.captions.sqlite, { status: 'complete', publishedThroughMs: 11_146_000, audioMs: 11_146_000,
        segments: 1, endedAt: NOW - 60_000 });
      seedSegment(h.captions.sqlite, { seq: 1, startMs: 0, endMs: 11_146_000,
        text: 'The whole sitting, transcribed for the test.' });
      const response = await call(envFor(h.civic.db, h.captions.db));
      const body = await response.json() as any;
      expect(body.coverage.transcribedMs).toBe(11_146_000);
      expect(body.coverage.audioMs).toBe(11_146_000);
      expect(body.coverage.percent).toBe(1);
      expect(body.coverage.complete).toBe(true);
      expect(body.coverage.partial).toBe(false);
    } finally {
      h.close();
    }
  });

  it('never shows a stale capture as live', async () => {
    const h = harness();
    try {
      seedSession(h.civic.sqlite);
      seedRun(h.captions.sqlite, { publishedThroughMs: 300_000, audioMs: 300_000, segments: 1 });
      seedSegment(h.captions.sqlite, { seq: 1, startMs: 0, endMs: 300_000,
        text: 'A passage that was captured long enough ago to be stale.', publishedAt: NOW - 200_000 });
      const response = await call(envFor(h.civic.db, h.captions.db));
      const body = await response.json() as any;
      expect(body.state).toBe('captions-stalled');
      expect(body.captions.stoppedAt).toBe(NOW - 200_000);
      expect(body.notices.en).toContain('stopped updating');
    } finally {
      h.close();
    }
  });

  it('uses the publisher\'s Question Period event, not a fixed 15-minute guess', async () => {
    const h = harness();
    try {
      seedSession(h.civic.sqlite, { mediaStartAt: '2026-12-09T10:00:00' });
      seedSession(h.civic.sqlite, { id: `46400:${TODAY}`, eventId: '46400',
        title: 'Question Period for HoC Sitting No. 181',
        mediaStartAt: '2026-12-09T10:00:00', actualStartAt: '2026-12-09T14:00:00',
        actualEndAt: '2026-12-09T15:10:00' });
      seedRun(h.captions.sqlite, { mediaStartAt: '2026-12-09T10:00:00',
        publishedThroughMs: 15_060_000, audioMs: 120_000, segments: 2 });
      seedSegment(h.captions.sqlite, { seq: 1, startMs: 960_000, endMs: 1_020_000,
        text: 'A long routine passage about the government budget and the cost of housing for families in Canada.' });
      seedSegment(h.captions.sqlite, { seq: 2, startMs: 15_000_000, endMs: 15_060_000,
        text: 'Does the minister agree the housing program is failing the families it was meant to serve?' });
      const response = await call(envFor(h.civic.db, h.captions.db));
      const body = await response.json() as any;
      expect(body.highlights[0].startClock).toBe('04:10:00');
      expect(body.highlights[0].text).toContain('housing program');
    } finally {
      h.close();
    }
  });

  it('switches to the official Hansard text and citation once superseded', async () => {
    const h = harness();
    try {
      seedSession(h.civic.sqlite, { status: 'adjourned', actualEndAt: '2026-12-09T15:00:00' });
      h.civic.sqlite.prepare(`INSERT INTO hansard_speeches
        (id, corpus_id, speaker, sitting_date, excerpt, source_url, search_text)
        VALUES ('hansard:en:45-1-181:1', 'hansard-federal', 'Minister', ?, ?,
          ?, 'housing program')`).run(TODAY,
        'The government believes the housing program must report on affordability, social housing and the cost of rents across Canada.',
        CITATION);
      const response = await call(envFor(h.civic.db, h.captions.db));
      const body = await response.json() as any;
      expect(body.state).toBe('hansard-published');
      expect(body.record).toMatchObject({ authority: 'hansard', citationUrl: CITATION.slice(0, CITATION.indexOf('#')) });
      expect(body.highlights[0]).toMatchObject({ source: 'hansard', transcript: 'official', speaker: 'Minister' });
      expect(body.highlights[0].citationUrl).toBe(CITATION);
      expect(body.notices.en).toContain('Hansard has published');
    } finally {
      h.close();
    }
  });

  it('says no sitting is listed yet when the publisher list is empty', async () => {
    const h = harness();
    try {
      const response = await call(envFor(h.civic.db), 'today', '', {}, { fetchText: async () => '{"Weeks":[]}' });
      const body = await response.json() as any;
      expect(body.state).toBe('not-sitting');
      expect(body.highlights).toEqual([]);
      expect(body.notices.en).toContain('No sitting is listed yet');
    } finally {
      h.close();
    }
  });

  it('picks up a sitting as soon as the publisher lists it, without a deploy', async () => {
    const h = harness();
    const compact = compactDate(TODAY);
    const list = JSON.stringify({ Weeks: [{ ContentEntityDatas: [{
      Id: 46300, Title: 'HoC Sitting No. 181', EntityStatusDesc: 'Live',
      ScheduledStart: `${TODAY}T14:00:00`, ActualStart: `${TODAY}T14:00:00`, ActualEnd: null,
      Location: 'West Block - Chamber', CommitteeId: null, CategoryId: 523, ForeignKey: '13721525',
    }] }] });
    const page = `<html><script>{"set_title":"HoC Sitting No. 181"}</script>
      <script>var contentEntityId = '46300'; var meetingStatus = 1;
      var availableStreams = [{"IsLive":true,"Enabled":true,"AudioOnly":true,
        "Url":"https://parlvuaudio02.azureedge.net/a/Playlist.m3u8?ContentEntity=46300","Lang":"fl","Tag":"Floor Audio"}];
      mediaStartTime : '${TODAY}T14:00:00',
      settings.ceLanguages = [];</script></html>`;
    const fetchText = async (url: string) => {
      if (url.includes('GetListViewData')) return list;
      if (url.includes('PowerBrowserV2')) return page;
      throw new Error(`Unexpected fetch: ${url}`);
    };
    try {
      const response = await call(envFor(h.civic.db, h.captions.db), 'today', '', {}, { fetchText });
      const body = await response.json() as any;
      expect(body.state).toBe('captions-stalled');
      expect(body.sessions).toHaveLength(1);
      expect(body.sittingNumber).toBe(181);
      expect(body.captions.lastSegmentAt).toBeNull();
      expect(body.highlights).toEqual([]);
      expect(body.notices.en).toContain('Captions stopped updating');
      const row = h.civic.sqlite.prepare('SELECT id FROM parlvu_live_session').get() as { id: string };
      expect(row.id).toBe(`${EVENT}:${TODAY}`);
      expect(compact).toHaveLength(8);
    } finally {
      h.close();
    }
  });

  it('identifies the sitting from capture metadata when discovery has no row', async () => {
    const h = harness();
    try {
      seedRun(h.captions.sqlite, { publishedThroughMs: 960_000, audioMs: 60_000, segments: 1 });
      seedSegment(h.captions.sqlite, { seq: 1, startMs: 900_000, endMs: 960_000,
        text: 'A substantive passage about the housing program and the cost of rents in Canada.' });
      const response = await call(envFor(h.civic.db, h.captions.db), 'today', '', {}, {
        fetchText: async () => '{"Weeks":[]}',
      });
      const body = await response.json() as any;
      expect(body.state).toBe('live');
      expect(body.sessions).toHaveLength(1);
      expect(body.sessions[0]).toMatchObject({ title: 'HoC Sitting No. 181', channelKind: 'chamber' });
      expect(body.sittingNumber).toBe(181);
      expect(body.highlights.length).toBeGreaterThan(0);
      expect(body.record.authority).toBe('parlvu');
    } finally {
      h.close();
    }
  });

  it('resolves yesterday without inventing a sitting', async () => {
    const h = harness();
    try {
      const response = await call(envFor(h.civic.db), 'yesterday', '', {}, {
        fetchText: async () => '{"Weeks":[]}',
      });
      const body = await response.json() as any;
      expect(body.resolvedFrom).toBe('yesterday');
      expect(body.date).not.toBe(TODAY);
      expect(body.state).toBe('unknown');
      expect(body.highlights).toEqual([]);
    } finally {
      h.close();
    }
  });

  it('rejects an unknown query parameter with a 400-class input error', async () => {
    const h = harness();
    try {
      await expect(call(envFor(h.civic.db, h.captions.db), 'today', '?since=1')).rejects.toMatchObject({ status: 400 });
    } finally {
      h.close();
    }
  });
});
