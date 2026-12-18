import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  activeSegmentIndex,
  buildWebVtt,
  captionLanguageToggle,
  formatClock,
  formatVttTimestamp,
  followReducer,
  normalizeCaptionSegments,
  playerOffsetMs,
  scrollTarget,
  selectCaptionTrack,
  torontoWallClockMs,
  validateWebVtt,
} from '../src/parlvu/captions';
import {
  captionEtag,
  captionJsonBody,
  loadParlvuCaptions,
  readCaptionRuns,
  readCaptionSession,
} from '../src/parlvu/captions.server';
import { loadParlvuPublic, matchParlvuPublicPath, parlvuDataResponse } from '../services/home/app/routes/parlvu-public.server';
import { officialEventPageUrl } from '../src/parlvu/official-url';
import type { AppEnv } from '../services/home/app/env.server';
import { testD1 } from './helpers/d1';

const SESSION = '46265:2026-12-08';
const RUN_ID = `${SESSION}:fl`;
const PLAYER = 'https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2/20261208/-1/46265';
const CAPTURE_SCHEMA = readFileSync(new URL('./fixtures/parlvu/captions-schema.sql', import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-09T16:00:00Z');

function captureHarness() {
  const state = testD1({ schema: CAPTURE_SCHEMA });
  return {
    ...state,
    insertRun(overrides: Partial<Record<string, unknown>> = {}) {
      const run = {
        id: RUN_ID,
        content_entity_id: '46265',
        event_date: '2026-12-08',
        title: 'HoC Sitting No. 181',
        track: 'fl',
        mode: 'backfill',
        player_url: PLAYER,
        playlist_url: 'https://parlvuaudio02.azureedge.net/secret/Playlist.m3u8?DVR&ContentEntity=46265',
        media_start_at: '2026-12-08T10:00:41',
        pre_roll_ms: 30_000,
        model: '@cf/openai/whisper-large-v3-turbo',
        status: 'complete',
        audio_ms: 34_881_994,
        speech_ms: 31_687_912,
        segments: 3,
        first_published_at: 1_796_832_958_705,
        published_through_ms: 34_881_994,
        updated_at: 1_796_836_452_486,
        ended_at: 1_796_836_452_486,
        ...overrides,
      };
      state.sqlite.prepare(`INSERT INTO caption_run
        (id, content_entity_id, event_date, title, track, mode, player_url, playlist_url, media_start_at,
         pre_roll_ms, model, status, audio_ms, speech_ms, segments, first_published_at,
         published_through_ms, updated_at, ended_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(run.id, run.content_entity_id, run.event_date, run.title, run.track, run.mode, run.player_url,
          run.playlist_url, run.media_start_at, run.pre_roll_ms, run.model, run.status, run.audio_ms,
          run.speech_ms, run.segments, run.first_published_at, run.published_through_ms, run.updated_at, run.ended_at);
      return run;
    },
    insertSegment(sequence: number, startMs: number, endMs: number, text: string, runId = RUN_ID) {
      state.sqlite.prepare(`INSERT INTO caption_segment
        (id, run_id, sequence, source_start_ms, source_end_ms, start_ms, end_ms, language, text,
         audio_sha256, model, observed_at, published_at, utterances_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'en', ?, ?, 'whisper', 0, 1, NULL)`)
        .run(`${runId}:${sequence}`, runId, sequence, startMs + 30_000, endMs + 30_000, startMs, endMs,
          text, `sha-${runId}-${sequence}`);
    },
    insertThreeCues() {
      this.insertSegment(3, 0, 10_000, 'The Honourable Secretary of State, Small Business and Tourism.');
      this.insertSegment(4, 10_000, 20_000, 'Madam Speaker, the government will act.');
      this.insertSegment(5, 20_000, 21_250, 'Thank you.');
    },
  };
}

function envFor(db: D1Database | undefined): AppEnv {
  return { CAPTIONS_DB: db } as unknown as AppEnv;
}

describe('WebVTT contract', () => {
  it('formats cue timestamps and clock labels', () => {
    expect(formatVttTimestamp(0)).toBe('00:00:00.000');
    expect(formatVttTimestamp(3_754_321)).toBe('01:02:34.321');
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(754_000)).toBe('12:34');
    expect(formatClock(3_754_000)).toBe('1:02:34');
  });

  it('orders cues, truncates overlaps and drops empty cues', () => {
    const segments = normalizeCaptionSegments([
      { startMs: 6_000, endMs: 9_000, text: 'third' },
      { startMs: 3_000, endMs: 6_000, text: 'second' },
      { startMs: 0, endMs: 4_000, text: 'first' },
      { startMs: 9_000, endMs: 9_000, text: 'zero length' },
      { startMs: 9_000, endMs: 10_000, text: '   ' },
    ]);
    expect(segments).toEqual([
      { startMs: 0, endMs: 4_000, text: 'first' },
      { startMs: 4_000, endMs: 6_000, text: 'second' },
      { startMs: 6_000, endMs: 9_000, text: 'third' },
    ]);
  });

  it('builds a WebVTT document that validates: monotonic and non-overlapping', () => {
    const vtt = buildWebVtt(SESSION, 'fl', [
      { startMs: 0, endMs: 4_000, text: 'the ability to buy equity stakes' },
      { startMs: 4_000, endMs: 8_000, text: 'a second cue' },
    ]);
    expect(vtt.startsWith('WEBVTT\n')).toBe(true);
    expect(vtt).toContain('NOTE ParlVu machine transcript - unofficial');
    const result = validateWebVtt(vtt);
    expect(result.errors).toEqual([]);
    expect(result.cues).toEqual([
      { startMs: 0, endMs: 4_000, text: 'the ability to buy equity stakes' },
      { startMs: 4_000, endMs: 8_000, text: 'a second cue' },
    ]);
  });

  it('escapes cue text that would otherwise end a timing line or open markup', () => {
    const vtt = buildWebVtt(SESSION, 'fl', [{ startMs: 0, endMs: 1_000, text: 'a --> b <c> & d' }]);
    expect(vtt).toContain('a --&gt; b &lt;c&gt; &amp; d');
    expect(validateWebVtt(vtt).valid).toBe(true);
  });

  it('rejects an overlapping or backwards stored VTT', () => {
    const overlap = 'WEBVTT\n\n1\n00:00:00.000 --> 00:00:05.000\none\n\n2\n00:00:04.000 --> 00:00:06.000\ntwo\n';
    expect(validateWebVtt(overlap).errors.join(' ')).toContain('overlaps');
    const backwards = 'WEBVTT\n\n1\n00:00:05.000 --> 00:00:05.000\none\n';
    expect(validateWebVtt(backwards).valid).toBe(false);
    expect(validateWebVtt('not vtt').errors).toContain('missing WEBVTT signature');
  });
});

describe('capture-store read path', () => {
  it('reads a run without selecting the playlist URL or capture internals', async () => {
    const h = captureHarness();
    try {
      h.insertRun();
      const runs = await readCaptionRuns(h.db, '46265', '2026-12-08');
      expect(runs).toHaveLength(1);
      expect(runs?.[0]).toMatchObject({ id: RUN_ID, track: 'fl', status: 'complete', audioMs: 34_881_994 });
      expect(JSON.stringify(runs)).not.toContain('Playlist.m3u8');
      expect(JSON.stringify(runs)).not.toContain('azureedge');
    } finally {
      h.close();
    }
  });

  it('serves a complete run from caption_segment with generated valid VTT', async () => {
    const h = captureHarness();
    try {
      h.insertRun();
      h.insertThreeCues();
      const result = await loadParlvuCaptions({ db: h.db, sessionId: SESSION, uiLanguage: 'en', now: NOW });
      expect(result.read.state).toBe('ready');
      if (result.read.state !== 'ready') throw new Error('expected ready');
      expect(result.read.language).toBe('fl');
      expect(result.read.vttSource).toBe('generated');
      expect(result.read.transcript.segments).toHaveLength(3);
      expect(result.read.transcript.coverage).toMatchObject({ complete: true, partial: false, runStatus: 'complete' });
      expect(validateWebVtt(result.read.vtt).valid).toBe(true);
      expect(validateWebVtt(result.read.vtt).cues).toHaveLength(3);
      expect(captionEtag(result.read)).toContain('parlvu-capture-v2-fl');
      expect(captionJsonBody(SESSION, result)).toMatchObject({ language: 'fl', unofficial: true });
    } finally {
      h.close();
    }
  });

  it('states partial coverage while a run is still running', async () => {
    const h = captureHarness();
    try {
      h.insertRun({ status: 'running', audio_ms: 5_000_000, published_through_ms: 5_500_000, ended_at: null });
      h.insertSegment(1, 0, 10_000, 'a first passage');
      h.insertSegment(2, 10_000, 20_000, 'a second passage');
      const result = await loadParlvuCaptions({ db: h.db, sessionId: SESSION, uiLanguage: 'en', now: NOW });
      expect(result.read.state).toBe('ready');
      if (result.read.state !== 'ready') throw new Error('expected ready');
      expect(result.read.transcript.coverage).toMatchObject({ partial: true, complete: false, runStatus: 'running' });
      expect(result.read.track.status).toBe('streaming');
    } finally {
      h.close();
    }
  });

  it('reports the published edge against the audio total, not the capture total', async () => {
    const h = captureHarness();
    try {
      // The 2026-12-13 UAT sitting: 5:24:08 of audio captured, 3:04:48 published.
      h.insertRun({ status: 'complete', audio_ms: 19_424_860, published_through_ms: 11_088_210 });
      h.insertSegment(1, 0, 11_000_000, 'A long passage from the sitting.');
      h.insertSegment(2, 11_000_000, 11_088_210, 'Thank you.');
      const result = await loadParlvuCaptions({ db: h.db, sessionId: SESSION, uiLanguage: 'en', now: NOW });
      expect(result.read.state).toBe('ready');
      if (result.read.state !== 'ready') throw new Error('expected ready');
      expect(result.read.transcript.coverage).toEqual({
        transcribedMs: 11_088_210,
        publishedThroughMs: 11_088_210,
        audioMs: 19_424_860,
        partial: true,
        complete: false,
        runStatus: 'complete',
      });
    } finally {
      h.close();
    }
  });

  it('is complete when the published edge reaches the audio total', async () => {
    const h = captureHarness();
    try {
      h.insertRun({ status: 'complete', audio_ms: 34_881_994, published_through_ms: 34_881_994 });
      h.insertSegment(1, 0, 34_881_994, 'The whole sitting, transcribed.');
      const result = await loadParlvuCaptions({ db: h.db, sessionId: SESSION, uiLanguage: 'en', now: NOW });
      expect(result.read.state).toBe('ready');
      if (result.read.state !== 'ready') throw new Error('expected ready');
      expect(result.read.transcript.coverage).toEqual({
        transcribedMs: 34_881_994,
        publishedThroughMs: 34_881_994,
        audioMs: 34_881_994,
        partial: false,
        complete: true,
        runStatus: 'complete',
      });
    } finally {
      h.close();
    }
  });

  it('reports no run as not-available, a missing binding as degraded, and a missing table as degraded', async () => {
    const h = captureHarness();
    try {
      const none = await loadParlvuCaptions({ db: h.db, sessionId: SESSION, uiLanguage: 'en', now: NOW });
      expect(none.read.state).toBe('not-available');
    } finally {
      h.close();
    }
    expect((await loadParlvuCaptions({ db: undefined, sessionId: SESSION, uiLanguage: 'en', now: NOW })).read)
      .toMatchObject({ state: 'degraded', reason: 'storage' });
    const empty = testD1({ schema: 'CREATE TABLE unrelated (id TEXT);' });
    try {
      expect((await loadParlvuCaptions({ db: empty.db, sessionId: SESSION, uiLanguage: 'en', now: NOW })).read)
        .toMatchObject({ state: 'degraded', reason: 'storage' });
    } finally {
      empty.close();
    }
  });

  it('offers the language toggle only when both official-language runs exist', async () => {
    const h = captureHarness();
    try {
      h.insertRun();
      h.insertRun({ id: `${SESSION}:en`, track: 'en', title: 'HoC Sitting No. 181' });
      h.insertRun({ id: `${SESSION}:fr`, track: 'fr', title: 'HoC Sitting No. 181' });
      h.insertThreeCues();
      h.insertSegment(1, 0, 4_000, 'An English interpretation passage.', `${SESSION}:en`);
      const requested = await loadParlvuCaptions({ db: h.db, sessionId: SESSION, requestedLanguage: 'en', uiLanguage: 'fr', now: NOW });
      expect(requested.toggle).toEqual(['en', 'fr']);
      expect(requested.read.state).toBe('ready');
      if (requested.read.state === 'ready') expect(requested.read.language).toBe('en');
      const floor = await loadParlvuCaptions({ db: h.db, sessionId: SESSION, requestedLanguage: 'fl', uiLanguage: 'en', now: NOW });
      expect(floor.read.state).toBe('ready');
      if (floor.read.state === 'ready') expect(floor.read.language).toBe('fl');
    } finally {
      h.close();
    }
  });
});

describe('public surface', () => {
  it('resolves a session from the capture run when it is not in the live index', async () => {
    const h = captureHarness();
    try {
      h.insertRun();
      h.insertThreeCues();
      const data = await loadParlvuPublic(envFor(h.db), { sessionId: SESSION, uiLanguage: 'en' }, { now: NOW });
      expect(data.session).toMatchObject({
        id: SESSION,
        title: 'HoC Sitting No. 181',
        eventDate: '2026-12-08',
        channelKind: 'chamber',
        status: 'adjourned',
        playerUrl: PLAYER,
        runStatus: 'complete',
        transcribedMs: 34_881_994,
      });
      expect(data.read.state).toBe('ready');
      expect(data.timelineStartMs).toBe(Date.UTC(2026, 11, 8, 15, 0, 41));
    } finally {
      h.close();
    }
  });

  it('serves cacheable VTT and transcript JSON from the capture rows', async () => {
    const h = captureHarness();
    try {
      h.insertRun();
      h.insertThreeCues();
      const env = envFor(h.db);
      const vttMatch = matchParlvuPublicPath(`/en/parlvu/${encodeURIComponent(SESSION)}/transcript.vtt`);
      if (!vttMatch) throw new Error('expected match');
      const vtt = await parlvuDataResponse(env, vttMatch, new Request(`https://civicsignal.test/en/parlvu/${encodeURIComponent(SESSION)}/transcript.vtt?track=fl`));
      expect(vtt.status).toBe(200);
      expect(vtt.headers.get('Content-Type')).toBe('text/vtt; charset=utf-8');
      expect(vtt.headers.get('Cache-Control')).toContain('public');
      const body = await vtt.text();
      const validation = validateWebVtt(body);
      expect(validation.valid).toBe(true);
      expect(validation.cues).toHaveLength(3);
      expect(body).not.toContain('Playlist.m3u8');
      expect(body).not.toContain('azureedge');

      const jsonMatch = matchParlvuPublicPath(`/en/parlvu/${encodeURIComponent(SESSION)}/transcript.json`);
      if (!jsonMatch) throw new Error('expected json match');
      const json = await parlvuDataResponse(env, jsonMatch, new Request(`https://civicsignal.test/en/parlvu/${encodeURIComponent(SESSION)}/transcript.json?track=fl`));
      expect(json.status).toBe(200);
      const transcript = JSON.parse(await json.text()) as { segments: unknown[]; unofficial: boolean; coverage: { partial: boolean }; vttUrl: string };
      expect(transcript.segments).toHaveLength(3);
      expect(transcript.unofficial).toBe(true);
      expect(transcript.coverage.partial).toBe(false);
      expect(transcript.vttUrl).toBe(`/en/parlvu/${encodeURIComponent(SESSION)}/transcript.vtt?track=fl`);
    } finally {
      h.close();
    }
  });

  it('keeps not-available only for a session with no run', async () => {
    const h = captureHarness();
    try {
      const env = envFor(h.db);
      for (const kind of ['vtt', 'json'] as const) {
        const match = matchParlvuPublicPath(`/en/parlvu/${encodeURIComponent(SESSION)}/transcript.${kind}`);
        if (!match) throw new Error('expected match');
        const response = await parlvuDataResponse(env, match, new Request(`https://civicsignal.test/en/parlvu/${encodeURIComponent(SESSION)}/transcript.${kind}`));
        expect(response.status).toBe(404);
        expect(response.headers.get('X-CivicSignal-Captions')).toBe('not-available');
        expect(response.headers.get('Cache-Control')).toBe('no-store');
      }
    } finally {
      h.close();
    }
  });

  it('reports a storage failure as degraded, never as no proceedings', async () => {
    const match = matchParlvuPublicPath(`/en/parlvu/${encodeURIComponent(SESSION)}/transcript.vtt`);
    if (!match) throw new Error('expected match');
    const response = await parlvuDataResponse(envFor(undefined), match, new Request('https://civicsignal.test/en/parlvu/x/transcript.vtt'));
    expect(response.status).toBe(503);
    expect(response.headers.get('X-CivicSignal-Captions')).toBe('degraded');
  });
});

describe('session identity and official player link', () => {
  it('accepts the canonical capture-store player page only for its own event and date', () => {
    expect(officialEventPageUrl(PLAYER, { eventId: '46265', eventDate: '2026-12-08' })).toBe(PLAYER);
    expect(officialEventPageUrl(PLAYER, { eventId: '46266', eventDate: '2026-12-08' })).toBeNull();
    expect(officialEventPageUrl(PLAYER, { eventId: '46265', eventDate: '2026-12-09' })).toBeNull();
    expect(officialEventPageUrl('https://example.com/Harmony/en/PowerBrowser/PowerBrowserV2/20261208/-1/46265', { eventId: '46265' })).toBeNull();
  });

  it('maps a Toronto wall clock to the player timeline and reads #t offsets', () => {
    expect(torontoWallClockMs('2026-12-08T10:00:41')).toBe(Date.UTC(2026, 11, 8, 15, 0, 41));
    expect(torontoWallClockMs('not a time')).toBeNull();
    expect(playerOffsetMs('#t=754')).toBe(754_000);
    expect(playerOffsetMs('#t=754.5s')).toBe(754_500);
    expect(playerOffsetMs('#t=nope')).toBeNull();
  });
});

describe('follow mode and segment selection', () => {
  const tracks = [
    { language: 'en' as const, status: 'complete' as const, updatedAt: 1 },
    { language: 'fr' as const, status: 'complete' as const, updatedAt: 2 },
  ];

  it('prefers the requested transcript language, then the UI language', () => {
    expect(selectCaptionTrack(tracks, 'fr', 'en')?.language).toBe('fr');
    expect(selectCaptionTrack(tracks, 'fl', 'fr')?.language).toBe('fr');
    expect(selectCaptionTrack(tracks, 'nonsense', 'en')?.language).toBe('en');
  });

  it('offers the toggle only when both official-language tracks exist', () => {
    expect(captionLanguageToggle(tracks)).toEqual(['en', 'fr']);
    expect(captionLanguageToggle([tracks[0]])).toEqual([]);
    expect(captionLanguageToggle([])).toEqual([]);
  });

  it('pauses on a manual scroll and only resumes on an explicit resume', () => {
    expect(followReducer('following', 'user-scroll')).toBe('paused');
    expect(followReducer('paused', 'user-scroll')).toBe('paused');
    expect(followReducer('paused', 'resume')).toBe('following');
    expect(followReducer('following', 'pause')).toBe('paused');
    expect(followReducer('following', 'resume')).toBe('following');
    expect(scrollTarget('following', 4)).toBe(4);
    expect(scrollTarget('paused', 4)).toBeNull();
  });

  it('finds the active segment at a player position', () => {
    const segments = [
      { startMs: 0, endMs: 1_000, text: 'a' },
      { startMs: 1_000, endMs: 2_000, text: 'b' },
      { startMs: 2_000, endMs: 3_000, text: 'c' },
    ];
    expect(activeSegmentIndex(segments, 0)).toBe(0);
    expect(activeSegmentIndex(segments, 1_000)).toBe(1);
    expect(activeSegmentIndex(segments, 2_999)).toBe(2);
    expect(activeSegmentIndex(segments, 3_000)).toBe(-1);
  });
});



describe('track selection', () => {
  async function requestData(db: D1Database, kind: 'vtt' | 'json', track: string): Promise<Response> {
    const match = matchParlvuPublicPath(`/en/parlvu/${encodeURIComponent(SESSION)}/transcript.${kind}`);
    if (!match) throw new Error('expected match');
    return parlvuDataResponse(envFor(db), match, new Request(
      `https://civicsignal.test/en/parlvu/${encodeURIComponent(SESSION)}/transcript.${kind}?track=${track}`,
    ));
  }

  it('serves each existing track its own bytes and its own NOTE language', async () => {
    const h = captureHarness();
    try {
      h.insertRun();
      h.insertRun({ id: `${SESSION}:en`, track: 'en' });
      h.insertRun({ id: `${SESSION}:fr`, track: 'fr' });
      h.insertThreeCues();
      h.insertSegment(1, 0, 4_000, 'English interpretation passage.', `${SESSION}:en`);
      h.insertSegment(1, 0, 4_000, 'Passage de l’interprétation française.', `${SESSION}:fr`);
      const bodies = new Map<string, string>();
      for (const track of ['en', 'fr', 'fl'] as const) {
        const response = await requestData(h.db, 'vtt', track);
        expect(response.status).toBe(200);
        const body = await response.text();
        expect(body).toContain(`language ${track}`);
        bodies.set(track, body);
      }
      expect(new Set(bodies.values()).size).toBe(3);
      expect(bodies.get('en')).toContain('English interpretation passage.');
      expect(bodies.get('fr')).toContain('interprétation française');
      expect(bodies.get('fl')).toContain('The Honourable Secretary of State');
    } finally {
      h.close();
    }
  });

  it('labels the track it serves and lists the available tracks when the request cannot be met', async () => {
    const h = captureHarness();
    try {
      h.insertRun();
      h.insertRun({ id: `${SESSION}:en`, track: 'en' });
      h.insertThreeCues();
      h.insertSegment(1, 0, 4_000, 'English only passage.', `${SESSION}:en`);
      const response = await requestData(h.db, 'vtt', 'fr');
      expect(response.status).toBe(200);
      const body = await response.text();
      expect(body).toContain('language en');
      expect(body).toContain('Requested track fr is not available; serving en. Available tracks: en, fl.');
      expect(body).not.toContain('language fr');

      const json = await requestData(h.db, 'json', 'fr');
      expect(json.status).toBe(200);
      expect(await json.json()).toMatchObject({ language: 'en', requestedTrack: 'fr', languages: ['en', 'fl'] });

      const page = await loadParlvuPublic(envFor(h.db), { sessionId: SESSION, uiLanguage: 'en' }, {
        requestedLanguage: 'fr', now: NOW,
      });
      expect(page.read).toMatchObject({ state: 'ready', language: 'en', requested: 'fr', available: ['en', 'fl'] });
      expect(page.activeTrack).toBe('en');
    } finally {
      h.close();
    }
  });
});

describe('bounded first page', () => {
  it('sends one window of cues and never the VTT body in loader data', async () => {
    const h = captureHarness();
    try {
      h.insertRun();
      for (let index = 0; index < 1_098; index += 1) {
        h.insertSegment(index, index * 3_000, index * 3_000 + 2_900,
          `Passage ${index}: a full sentence of machine-transcribed text from the sitting.`);
      }
      const page = await loadParlvuPublic(envFor(h.db), { sessionId: SESSION, uiLanguage: 'en' }, { now: NOW });
      if (page.read.state !== 'ready') throw new Error('expected ready');
      expect(page.read.transcript.segments).toHaveLength(500);
      expect(page.read.window).toEqual({ start: 598, total: 1_098 });
      const payload = JSON.stringify(page);
      expect(payload).not.toContain('WEBVTT');
      expect(payload).not.toContain('Passage 0:');
      const captions = await loadParlvuCaptions({ db: h.db, sessionId: SESSION, uiLanguage: 'en', now: NOW });
      const vttBytes = captions.read.state === 'ready' ? captions.read.vtt.length : 0;
      // Before this change the same fixture serialised 439,706 B (all 1,098 cues
      // plus the 212,039 B VTT); now it is 102,793 B and smaller than the VTT.
      expect(vttBytes).toBeGreaterThan(0);
      expect(payload.length).toBeLessThan(vttBytes);
      expect(payload.length).toBeLessThan(150_000);
    } finally {
      h.close();
    }
  });
});

describe('retired 0017 tables', () => {
  it('leaves the old corpus tables in place but no longer reads them', () => {
    const corpus = testD1();
    try {
      const names = corpus.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
        .map((row) => String(row.name));
      expect(names).toEqual(expect.arrayContaining(['parlvu_caption_track', 'parlvu_caption_segment']));
      expect(corpus.sqlite.prepare('SELECT count(*) AS n FROM parlvu_caption_track').get()).toEqual({ n: 0 });
    } finally {
      corpus.close();
    }
    const migration = readFileSync(new URL('../migrations/0018_retire_parlvu_caption_read_tables.sql', import.meta.url), 'utf8');
    expect(migration).toContain('Retired: parlvu_caption_track, parlvu_caption_segment');
    const executable = migration.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
    expect(executable).not.toMatch(/DROP\s+TABLE/iu);
  });

  it('reads session metadata from caption_run without a live-index row', async () => {
    const h = captureHarness();
    try {
      h.insertRun();
      const session = await readCaptionSession(h.db, SESSION, NOW);
      expect(session).toMatchObject({ id: SESSION, title: 'HoC Sitting No. 181', runStatus: 'complete', track: 'fl' });
    } finally {
      h.close();
    }
  });
});
