import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  captionLanguage, cuesForSegment, normalizeCues, parseMediaPlaylist, planCapture, resolvePlaylistUri,
  variantPlaylistUri, vttFromCues,
} from '../src/parlvu/caption-geometry';
import type { AsrProvider } from '../services/parlvu-captions/provider';
import {
  CAPTION_GUARD_MS, captureEvent, captureStep, readRun, readSegments, startRun, torontoLocalEpoch,
  type CaptureDeps, type CaptureEnv,
} from '../services/parlvu-captions/capture';
import { inSittingWindow, parseHomeEvents, captureOrder } from '../services/parlvu-captions/schedule';
import worker from '../services/parlvu-captions/worker';
import { testD1 } from './helpers/d1';

// The worker extends WorkflowEntrypoint; tests only exercise its handlers.
vi.mock('cloudflare:workers', () => ({
  WorkflowEntrypoint: class {
    constructor(readonly ctx: unknown, readonly env: unknown) {}
  },
}));

const SCHEMA = readFileSync('services/parlvu-captions/migrations/0001_captions.sql', 'utf8')
  + readFileSync('services/parlvu-captions/migrations/0002_utterances.sql', 'utf8')
  + readFileSync('services/parlvu-captions/migrations/0003_live_end.sql', 'utf8');

function memoryBucket() {
  const objects = new Map<string, Uint8Array>();
  return {
    objects,
    async put(key: string, value: string | ArrayBuffer | Uint8Array) {
      objects.set(key, typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value as ArrayBuffer));
    },
    async get(key: string) {
      const bytes = objects.get(key);
      if (!bytes) return null;
      return { json: async () => JSON.parse(new TextDecoder().decode(bytes)), text: async () => new TextDecoder().decode(bytes) };
    },
    async head(key: string) { return objects.has(key) ? {} : null; },
    async delete() { /* unused */ },
  };
}

interface PageOverride { status: number; end: string | null; preRoll?: number; stream?: string }

function playerHtml(page: PageOverride): string {
  const end = page.end ? `'${page.end}'` : "''";
  return `var contentEntityId = 900; var meetingStatus = ${page.status};
mediaStartTime : '2026-12-08T10:00:00'; mediaEndTime : ${end};
var availableStreams = [{"IsLive":${page.status === 1},"AudioOnly":true,"Lang":"fl","Tag":"Floor Audio","PreRoll":${page.preRoll ?? 30},"Url":"${page.stream ?? 'https://cdn.example/event/playlist.m3u8?audioindex=0'}"}];`;
}

function playlist(count: number, sequence = 0): string {
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:10', `#EXT-X-MEDIA-SEQUENCE:${sequence}`];
  for (let index = 0; index < count; index++) {
    lines.push('#EXTINF:10.0,', `media_${sequence + index}.aac?audioindex=0`);
  }
  return lines.join('\n');
}

interface HarnessOptions {
  now?: () => number;
  audio?: (url: string) => Uint8Array;
  playlists?: string[];
  /** When true, ASR returns empty text (silence). */
  empty?: () => boolean;
  page?: () => PageOverride;
  pageThrows?: () => boolean;
}

function harness(options: HarnessOptions = {}) {
  const d1 = testD1({ schema: SCHEMA });
  const bucket = memoryBucket();
  const calls: string[] = [];
  let playlistText = options.playlists?.[0] ?? playlist(6);
  let playlistIndex = 0;
  let asrCalls = 0;
  const stats = { get asrCalls() { return asrCalls; } };
  const provider: AsrProvider = {
    id: 'test-asr',
    async transcribe() {
      asrCalls++;
      if (options.empty?.()) {
        return {
          text: '', language: 'en', languageProbability: 1, durationSec: 10, speechSec: 0,
          utterances: [], avgLogprob: null, noSpeechProb: 0.99, neurons: 7.76,
        };
      }
      return {
        text: 'hello world', language: 'en', languageProbability: 1, durationSec: 10, speechSec: 10,
        utterances: [{ startSec: 0, endSec: 4, text: 'hello' }, { startSec: 4.5, endSec: 9, text: 'world' }],
        avgLogprob: -0.3, noSpeechProb: 0, neurons: 7.76,
      };
    },
  };
  const page = () => options.page?.() ?? { status: -1 as const, end: '2026-12-08T11:00:00' };
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('/PowerBrowser/') || url.endsWith('/player')) {
      if (options.pageThrows?.()) throw new Error('player page unavailable');
      return new Response(playerHtml(page()), { status: 200 });
    }
    if (url.includes('playlist.m3u8')) return new Response(playlistText, { status: 200 });
    const bytes = options.audio ? options.audio(url) : new TextEncoder().encode('x'.repeat(2048) + url);
    return new Response(bytes, { status: 200, headers: { 'content-type': 'audio/x-aac' } });
  }) as typeof fetch;
  let now = options.now ? options.now() : Date.UTC(2026, 11, 8, 15, 0, 0);
  const deps: CaptureDeps = {
    fetch: fetchImpl, provider,
    now: () => (options.now ? options.now() : now),
    playerUrl: () => 'https://parlvu.example/player',
  } as CaptureDeps;
  const env = {
    CAPTIONS_DB: d1.db, CAPTIONS: bucket, AI: {}, PARLVU_CAPTIONS: 'on',
  } as unknown as CaptureEnv;
  return {
    env, deps, d1, bucket, calls, stats, provider,
    setPlaylist(text: string) { playlistText = text; playlistIndex++; },
    next() { playlistText = options.playlists?.[Math.min(++playlistIndex, (options.playlists?.length ?? 1) - 1)] ?? playlistText; },
    advance(ms: number) { now += ms; },
    now: () => now,
  };
}
describe('HLS media playlist', () => {
  it('reads the target, sequence and per-segment durations', () => {
    const parsed = parseMediaPlaylist(playlist(3, 7));
    expect(parsed.targetDurationMs).toBe(10_000);
    expect(parsed.mediaSequence).toBe(7);
    expect(parsed.segments.map((segment) => segment.sequence)).toEqual([7, 8, 9]);
    expect(parsed.segments[0].durationMs).toBe(10_000);
    expect(resolvePlaylistUri('https://cdn.example/event/playlist.m3u8?x=1', 'media_7.aac?x=1'))
      .toBe('https://cdn.example/event/media_7.aac?x=1');
  });
});

describe('master playlist', () => {
  it('follows one variant level and recognises a media playlist', () => {
    expect(variantPlaylistUri('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=64001\nchunklist.m3u8?audioindex=0'))
      .toBe('chunklist.m3u8?audioindex=0');
    expect(variantPlaylistUri('#EXTM3U\n#EXTINF:10.0,\nmedia_0.aac')).toBeNull();
  });
});

describe('timeline alignment', () => {
  it('places VOD segments from zero and subtracts the publisher pre-roll', () => {
    const plan = planCapture(parseMediaPlaylist(playlist(6)), {
      afterSequence: -1, anchor: null, preRollMs: 30_000, limit: 10,
    });
    expect(plan.segments.slice(0, 3).every((segment) => segment.preRollOnly)).toBe(true);
    expect(plan.segments[3]).toMatchObject({ sourceStartMs: 30_000, startMs: 0, endMs: 10_000, preRollOnly: false });
    expect(plan.segments[4].startMs).toBe(10_000);
    expect(plan.segments[5].startMs).toBe(20_000);
  });

  it('never replans a published sequence and estimates a gap once', () => {
    const plan = planCapture(parseMediaPlaylist(playlist(10)), {
      afterSequence: 2, anchor: { sequence: 2, endMs: 30_000 }, preRollMs: 0, limit: 10,
    });
    expect(plan.segments[0].sequence).toBe(3);
    expect(plan.segments[0].sourceStartMs).toBe(30_000);
    const sliding = parseMediaPlaylist(playlist(5, 40));
    const resumed = planCapture(sliding, {
      afterSequence: 30, anchor: { sequence: 30, endMs: 310_000 }, preRollMs: 0, limit: 10,
    });
    expect(resumed.skipped).toBe(9);
    expect(resumed.segments[0].sourceStartMs).toBe(310_000 + 9 * 10_000);
    expect(resumed.segments[0].estimated).toBe(true);
  });

  it('anchors a sliding live window to the wall clock edge', () => {
    const plan = planCapture(parseMediaPlaylist(playlist(4, 100)), {
      afterSequence: 99, anchor: null, preRollMs: 0, limit: 1, liveEdgeMs: 1_040_000,
    });
    expect(plan.segments[0].sourceStartMs).toBe(1_000_000);
    expect(plan.segments[0].estimated).toBe(true);
  });

  it('clamps cues to their segment and removes overlaps', () => {
    const cues = cuesForSegment({ startMs: 10_000, endMs: 20_000 }, [
      { startSec: 0, endSec: 4, text: 'one' },
      { startSec: 3.5, endSec: 12, text: 'two' },
      { startSec: 11, endSec: 12, text: 'past the end' },
    ]);
    expect(cues[1]).toMatchObject({ startMs: 13_500, endMs: 20_000 });
    const normalized = normalizeCues([
      { startMs: 0, endMs: 5000, text: 'a' },
      { startMs: 4000, endMs: 8000, text: 'b' },
      { startMs: 4500, endMs: 4600, text: 'inside b' },
    ]);
    expect(normalized.map((cue) => cue.startMs)).toEqual([0, 5000]);
    expect(normalized[1].text).toBe('b inside b');
  });

  it('writes WebVTT with provenance and millisecond timestamps', () => {
    const vtt = vttFromCues([{ startMs: 3_600_000 + 61_500, endMs: 3_600_000 + 62_000, text: 'bonjour' }], {
      track: 'fl', language: 'fr', title: 'HoC Sitting No. 181',
    });
    expect(vtt.startsWith('WEBVTT\n\nNOTE ParlVu Floor')).toBe(true);
    expect(vtt).toContain('01:01:01.500 --> 01:01:02.000');
    expect(vtt).toContain('bonjour');
  });

  it('keeps a low-confidence language as undetermined', () => {
    expect(captionLanguage('en', 0.9)).toBe('en');
    expect(captionLanguage('fr', 0.9)).toBe('fr');
    expect(captionLanguage('en', 0.2)).toBe('und');
    expect(captionLanguage('de', 1)).toBe('und');
  });
});

describe('sitting window and discovery', () => {
  it('is open on a weekday inside 08:30-20:30 Toronto and closed otherwise', () => {
    expect(inSittingWindow(Date.parse('2026-12-09T18:59:00Z'))).toBe(true); // 13:59 EST
    expect(inSittingWindow(Date.parse('2026-12-09T02:00:00Z'))).toBe(false); // 21:00 EST
    expect(inSittingWindow(Date.parse('2026-12-12T18:00:00Z'))).toBe(false); // Saturday
    expect(inSittingWindow(Date.parse('2026-12-09T12:00:00Z'))).toBe(false); // 07:00 EST
  });

  it('reads the home-page fallback and orders the day', () => {
    const html = `
      <a href="/Harmony/en/PowerBrowser/PowerBrowserV2/20261209/-1/46266" title="HoC Sitting No. 182"></a>
      <a href="/Harmony/en/PowerBrowser/PowerBrowserV2/20261209/-1/46326" title="FEWO Meeting No. 62"></a>
      <a href="/Harmony/fr/PowerBrowser/PowerBrowserV2/20261209/-1/46332" title="Question Period for HoC Sitting No. 182"></a>
      <a href="/Harmony/en/PowerBrowser/PowerBrowserV2/20261209/-1/46266" title="HoC Sitting No. 182"></a>
      <a href="/Harmony/en/PowerBrowser/PowerBrowserV2/20261208/-1/46265" title="HoC Sitting No. 181"></a>`;
    const events = parseHomeEvents(html, '2026-12-09');
    expect(events).toHaveLength(3);
    expect(captureOrder(events).map((event) => event.kind)).toEqual(['chamber', 'question-period', 'committee']);
  });

  it('converts a ParlVu Toronto wall clock to an epoch', () => {
    expect(torontoLocalEpoch('2026-12-08T10:00:00')).toBe(Date.parse('2026-12-08T15:00:00Z'));
  });
});

describe('capture', () => {
  it('backfills past the pre-roll, stores timestamped segments and a VTT', async () => {
    const h = harness();
    const run = await startRun(h.env, { contentEntityId: '900', eventDate: '2026-12-08' }, h.deps);
    expect(run.preRollMs).toBe(30_000);
    const result = await captureEvent(h.env, run.id, h.deps);
    expect(result.done).toBe(true);
    expect(result.published).toBe(3);
    expect(h.stats.asrCalls).toBe(3);

    const segments = await readSegments(h.env, run.id);
    expect(segments.map((segment) => segment.start_ms)).toEqual([0, 10_000, 20_000]);
    expect(segments.every((segment) => segment.end_ms - segment.start_ms === 10_000)).toBe(true);
    expect(segments.every((segment) => segment.language === 'en')).toBe(true);

    const stored = await readRun(h.env, run.id);
    expect(stored).toMatchObject({ status: 'complete', segments: 3, audioMs: 30_000, speechMs: 30_000 });
    const vttKey = stored?.vttKey ?? '';
    expect(vttKey).toContain('parlvu-captions/v1/vtt/');
    const vtt = await h.bucket.get(vttKey) as { text(): Promise<string> };
    const text = await vtt.text();
    expect(text).toContain('00:00:00.000 --> 00:00:04.000');
    expect(text).toContain('00:00:14.500 --> 00:00:19.000');
  });

  it('is idempotent: a second pass makes no ASR call and adds no row', async () => {
    const h = harness();
    const run = await startRun(h.env, { contentEntityId: '900', eventDate: '2026-12-08' }, h.deps);
    await captureEvent(h.env, run.id, h.deps);
    const before = (await readSegments(h.env, run.id)).length;
    const calls = h.stats.asrCalls;
    await captureEvent(h.env, run.id, h.deps);
    expect(h.stats.asrCalls).toBe(calls);
    expect((await readSegments(h.env, run.id)).length).toBe(before);
  });

  it('transcribes the same audio bytes once across two runs', async () => {
    const h = harness({ audio: () => new TextEncoder().encode('y'.repeat(4096)) });
    const first = await startRun(h.env, { contentEntityId: '900', eventDate: '2026-12-08' }, h.deps);
    await captureEvent(h.env, first.id, h.deps);
    const calls = h.stats.asrCalls;
    const second = await startRun(h.env, { contentEntityId: '901', eventDate: '2026-12-08' }, h.deps);
    await captureEvent(h.env, second.id, h.deps);
    expect(h.stats.asrCalls).toBe(calls);
    expect((await readSegments(h.env, second.id)).length).toBe(3);
  });

  it('resumes from the stored sequence without refetching audio', async () => {
    const h = harness();
    const run = await startRun(h.env, { contentEntityId: '900', eventDate: '2026-12-08' }, h.deps);
    // Simulate a crash after two published segments.
    h.setPlaylist(playlist(5));
    await h.env.CAPTIONS_DB.prepare(`UPDATE caption_run SET status = 'running', last_sequence = 3, last_source_end_ms = 40000 WHERE id = ?`)
      .bind(run.id).run();
    h.calls.length = 0;
    await captureEvent(h.env, run.id, h.deps);
    const audioFetches = h.calls.filter((url) => url.includes('.aac'));
    expect(audioFetches).toEqual(['https://cdn.example/event/media_4.aac?audioindex=0']);
  });

  it('does not transcribe a segment still at the live edge', async () => {
    const h = harness({ playlists: [playlist(4)] });
    const run = await startRun(h.env, { contentEntityId: '900', eventDate: '2026-12-08', mode: 'live' }, h.deps);
    // 15:00:45Z is 45 s after 10:00 EST, with 30 s of pre-roll: edge = 75 s.
    const first = await captureStep(h.env, run.id, { limit: 10, live: true, now: Date.UTC(2026, 11, 8, 15, 0, 5) }, h.deps);
    // edge 35 s; guard 15 s => complete up to 20 s. Pre-roll 30 s -> nothing yet.
    expect(first.published).toBe(0);
    const second = await captureStep(h.env, run.id, {
      limit: 10, live: true, now: Date.UTC(2026, 11, 8, 15, 0, 5) + 40_000,
    }, h.deps);
    expect(second.published).toBeGreaterThan(0);
    const segments = await readSegments(h.env, run.id);
    expect(segments.every((segment) => segment.end_ms <= 40_000)).toBe(true);
    expect(CAPTION_GUARD_MS).toBe(15_000);
  });

  it('records latency from first playlist sighting to publication', async () => {
    const h = harness({ playlists: [playlist(4)] });
    const run = await startRun(h.env, { contentEntityId: '900', eventDate: '2026-12-08', mode: 'live' }, h.deps);
    const t0 = Date.UTC(2026, 11, 8, 15, 0, 5);
    await captureStep(h.env, run.id, { limit: 10, live: true, now: t0 }, h.deps); // observes, publishes nothing
    const t1 = t0 + 20_000;
    const result = await captureStep(h.env, run.id, { limit: 10, live: true, now: t1 }, h.deps);
    expect(result.published).toBeGreaterThan(0);
    expect(result.latenciesMs.every((value) => value >= 20_000)).toBe(true);
  });
});
describe('live end detection', () => {
  const START = Date.UTC(2026, 11, 8, 15, 0, 0); // 10:00 America/Toronto

  it('ends an adjourned run on a silent tail and never publishes the silence', async () => {
    let live = true;
    let empty = false;
    const h = harness({
      page: () => ({ status: live ? 1 : -1, end: live ? null : '2026-12-08T11:07:00', preRoll: 0 }),
      empty: () => empty,
      playlists: [playlist(11)],
    });
    const run = await startRun(h.env, { contentEntityId: '900', eventDate: '2026-12-08', mode: 'live' }, h.deps);

    await captureStep(h.env, run.id, { limit: 40, live: true, now: START + 100_000 }, h.deps);
    const withText = await readRun(h.env, run.id);
    expect(withText?.segments).toBeGreaterThan(0);
    const textRows = withText?.segments ?? 0;
    const textThrough = withText?.publishedThroughMs ?? 0;

    empty = true;
    h.setPlaylist(playlist(21));
    await captureStep(h.env, run.id, { limit: 40, live: true, now: START + 200_000 }, h.deps);
    const silent = await readRun(h.env, run.id);
    expect(silent?.segments).toBe(textRows); // no rows for silence
    expect(silent?.publishedThroughMs).toBe(textThrough); // no inflated timeline
    expect(silent?.emptyTail).toBeGreaterThanOrEqual(6);
    expect(silent?.status).toBe('running');

    live = false; // the page now says Adjourned with an end time
    const ended = await captureStep(h.env, run.id, { limit: 40, live: true, now: START + 330_000 }, h.deps);
    expect(ended.done).toBe(true);
    const final = await readRun(h.env, run.id);
    expect(final?.status).toBe('complete');
    expect(final?.endedAt).not.toBeNull();
    expect(final?.mediaEndAt).toBe('2026-12-08T11:07:00');
    expect(final?.segments).toBe(textRows);
  });

  it('keeps a paused sitting alive and resumes when text returns', async () => {
    let empty = false;
    const h = harness({
      page: () => ({ status: 1, end: null, preRoll: 0 }),
      empty: () => empty,
      playlists: [playlist(10)],
    });
    const run = await startRun(h.env, { contentEntityId: '900', eventDate: '2026-12-08', mode: 'live' }, h.deps);
    await captureStep(h.env, run.id, { limit: 40, live: true, now: START + 90_000 }, h.deps);
    empty = true;
    h.setPlaylist(playlist(16));
    await captureStep(h.env, run.id, { limit: 40, live: true, now: START + 150_000 }, h.deps);
    const paused = await readRun(h.env, run.id);
    expect(paused?.status).toBe('running');
    expect(paused?.emptyTail).toBeGreaterThanOrEqual(6);

    empty = false;
    h.setPlaylist(playlist(27));
    await captureStep(h.env, run.id, { limit: 40, live: true, now: START + 260_000 }, h.deps);
    const resumed = await readRun(h.env, run.id);
    expect(resumed?.status).toBe('running');
    expect(resumed?.emptyTail).toBe(0);
    expect(resumed?.segments).toBeGreaterThan(paused?.segments ?? 0);
  });

  it('does not end when the page cannot be read', async () => {
    let live = true;
    let empty = true;
    let unreadable = false;
    const h = harness({
      page: () => ({ status: live ? 1 : -1, end: '2026-12-08T11:07:00', preRoll: 0 }),
      pageThrows: () => unreadable,
      empty: () => empty,
      playlists: [playlist(31)],
    });
    const run = await startRun(h.env, { contentEntityId: '900', eventDate: '2026-12-08', mode: 'live' }, h.deps);
    await captureStep(h.env, run.id, { limit: 40, live: true, now: START + 300_000 }, h.deps);
    empty = true; live = false; unreadable = true;
    const result = await captureStep(h.env, run.id, { limit: 40, live: true, now: START + 300_000 }, h.deps);
    expect(result.done).toBe(false);
    expect((await readRun(h.env, run.id))?.status).toBe('running');
  });
});

describe('bounded capture failure', () => {
  it('fails the run after three too-small segments instead of running forever', async () => {
    const h = harness({
      page: () => ({ status: 1, end: null, preRoll: 0 }),
      audio: () => new TextEncoder().encode('e'.repeat(255)),
      playlists: [playlist(30)],
    });
    const run = await startRun(h.env, { contentEntityId: '900', eventDate: '2026-12-08', mode: 'live' }, h.deps);
    for (let attempt = 1; attempt <= 3; attempt++) {
      await captureStep(h.env, run.id, { limit: 1, live: true, now: Date.UTC(2026, 11, 8, 15, 0, 0) + 300_000 + attempt * 30_000 }, h.deps);
    }
    const failed = await readRun(h.env, run.id);
    expect(failed?.status).toBe('failed');
    expect(failed?.consecutiveFailures).toBeGreaterThanOrEqual(3);
    expect(failed?.lastError).toContain('too small');
    expect(failed?.endedAt).not.toBeNull();
  });
});

describe('ASR kill switch', () => {
  it('starts no workflow when PARLVU_CAPTIONS is off', async () => {
    const create = vi.fn();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const env = { PARLVU_CAPTIONS: 'off', CAPTURE: { create } } as unknown as Parameters<typeof worker.scheduled>[1];
      const event = { scheduledTime: Date.now(), cron: '*/5 * * * *', noRetry() { /* unused */ } };
      await worker.scheduled(event as unknown as Parameters<typeof worker.scheduled>[0], env);
      expect(create).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('refuses POST /capture with 503 when PARLVU_CAPTIONS is off', async () => {
    const env = { PARLVU_CAPTIONS: 'off', CAPTIONS_TRIGGER: 'secret' } as unknown as Parameters<typeof worker.fetch>[1];
    const response = await worker.fetch(new Request('https://captions.example/capture', {
      method: 'POST',
      headers: { authorization: 'Bearer secret', 'content-type': 'application/json' },
      body: JSON.stringify({ eventId: '900', eventDate: '2026-12-08' }),
    }), env);
    expect(response.status).toBe(503);
    expect(((await response.json()) as { error: string }).error).toContain('PARLVU_CAPTIONS');
  });

  it('keeps startRun refusing when PARLVU_CAPTIONS is off', async () => {
    const h = harness();
    h.env.PARLVU_CAPTIONS = 'off';
    await expect(startRun(h.env, { contentEntityId: '900', eventDate: '2026-12-08' }, h.deps))
      .rejects.toThrow(/PARLVU_CAPTIONS/u);
  });

  it('stops an in-flight run before the next ASR call when PARLVU_CAPTIONS is off', async () => {
    const h = harness();
    const run = await startRun(h.env, { contentEntityId: '900', eventDate: '2026-12-08' }, h.deps);
    h.env.PARLVU_CAPTIONS = 'off';
    const result = await captureStep(h.env, run.id, { limit: 10, live: false }, h.deps);
    expect(h.stats.asrCalls).toBe(0);
    expect(result.done).toBe(true);
    expect(result.error).toContain('PARLVU_CAPTIONS');
    const stored = await readRun(h.env, run.id);
    expect(stored?.status).toBe('pending');
    expect(stored?.lastError).toContain('PARLVU_CAPTIONS');
  });
});

describe('daily audio-minute cap', () => {
  it('makes no ASR call and fails the run when the day is at the cap', async () => {
    const h = harness();
    h.env.CAPTIONS_DAILY_MINUTES = '1';
    const run = await startRun(h.env, { contentEntityId: '900', eventDate: '2026-12-08' }, h.deps);
    await h.env.CAPTIONS_DB.prepare('UPDATE caption_run SET audio_ms = 60000 WHERE id = ?').bind(run.id).run();
    const result = await captureStep(h.env, run.id, { limit: 10, live: false }, h.deps);
    expect(h.stats.asrCalls).toBe(0);
    expect(result.published).toBe(0);
    expect(result.error).toContain('CAPTIONS_DAILY_MINUTES');
    const stored = await readRun(h.env, run.id);
    expect(stored?.status).toBe('failed');
    expect(stored?.lastError).toContain('CAPTIONS_DAILY_MINUTES');
  });

  it('transcribes normally while the day is under the cap', async () => {
    const h = harness();
    h.env.CAPTIONS_DAILY_MINUTES = '1';
    const run = await startRun(h.env, { contentEntityId: '900', eventDate: '2026-12-08' }, h.deps);
    const result = await captureStep(h.env, run.id, { limit: 10, live: false }, h.deps);
    expect(h.stats.asrCalls).toBeGreaterThan(0);
    expect(result.published).toBeGreaterThan(0);
    expect((await readRun(h.env, run.id))?.status).not.toBe('failed');
  });
});

describe('run identity', () => {
  it('keeps the live playlist when the page later resolves to the archive', async () => {
    let stream = 'https://cdn.example/live/playlist.m3u8?DVR';
    const h = harness({
      page: () => ({ status: 1, end: null, preRoll: 0, stream }),
      playlists: [playlist(10)],
    });
    const run = await startRun(h.env, { contentEntityId: '900', eventDate: '2026-12-08', mode: 'live' }, h.deps);
    expect(run.playlistUrl).toContain('/live/');
    stream = 'https://cdn.example/vod/playlist.m3u8?audioindex=0';
    const resumed = await startRun(h.env, { contentEntityId: '900', eventDate: '2026-12-08', mode: 'live' }, h.deps);
    expect(resumed.playlistUrl).toBe('https://cdn.example/live/playlist.m3u8?DVR');
  });
});
