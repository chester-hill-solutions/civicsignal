import { describe, expect, it } from 'vitest';
import {
  activeSegmentIndex,
  buildWebVtt,
  captionLanguageToggle,
  captionTranscriptKey,
  captionVttKey,
  formatClock,
  formatVttTimestamp,
  followReducer,
  normalizeCaptionSegments,
  parseTranscriptDocument,
  playerOffsetMs,
  scrollTarget,
  selectCaptionTrack,
  torontoWallClockMs,
  validateWebVtt,
} from '../src/parlvu/captions';
import {
  captionJsonBody,
  captionEtag,
  loadParlvuCaptions,
  readCaptionTracks,
  type ParlvuCaptionBucket,
} from '../src/parlvu/captions.server';
import {
  matchParlvuPublicPath,
  parlvuDataResponse,
} from '../services/home/app/routes/parlvu-public.server';
import type { AppEnv } from '../services/home/app/env.server';
import { testD1 } from './helpers/d1';

const SESSION = '46229:2026-12-07';

function bucket(objects: Record<string, string> = {}): ParlvuCaptionBucket {
  return {
    async get(key) {
      return key in objects ? { text: async () => objects[key] } : null;
    },
  };
}

function harness() {
  const state = testD1();
  return {
    ...state,
    insertTrack(language: 'en' | 'fr' | 'fl', status: 'pending' | 'streaming' | 'complete' | 'failed', updatedAt = 1_765_000_000_000) {
      state.sqlite.prepare(`INSERT INTO parlvu_caption_track
        (id, session_id, language, status, source, updated_at) VALUES (?, ?, ?, ?, 'asr', ?)`)
        .run(`${SESSION}:${language}`, SESSION, language, status, updatedAt);
    },
    insertSegment(language: 'en' | 'fr' | 'fl', seq: number, startMs: number, endMs: number, text: string) {
      state.sqlite.prepare(`INSERT INTO parlvu_caption_segment
        (id, session_id, language, seq, start_ms, end_ms, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0)`)
        .run(`${SESSION}:${language}:${seq}`, SESSION, language, seq, startMs, endMs, text);
    },
  };
}

describe('WebVTT contract', () => {
  it('formats cue timestamps and clock labels', () => {
    expect(formatVttTimestamp(0)).toBe('00:00:00.000');
    expect(formatVttTimestamp(3_754_321)).toBe('01:02:34.321');
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(754_000)).toBe('12:34');
    expect(formatClock(3_754_000)).toBe('1:02:34');
  });

  it('orders cues, truncates overlaps instead of inventing silence, and drops empty cues', () => {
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
    const vtt = buildWebVtt(SESSION, 'en', [
      { startMs: 0, endMs: 4_000, text: 'the ability to buy equity stakes' },
      { startMs: 4_000, endMs: 8_000, text: 'a second cue' },
    ]);
    expect(vtt.startsWith('WEBVTT\n')).toBe(true);
    expect(vtt).toContain('NOTE ParlVu machine transcript - unofficial');
    const result = validateWebVtt(vtt);
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.cues).toEqual([
      { startMs: 0, endMs: 4_000, text: 'the ability to buy equity stakes' },
      { startMs: 4_000, endMs: 8_000, text: 'a second cue' },
    ]);
  });

  it('escapes cue text that would otherwise end a timing line or open markup', () => {
    const vtt = buildWebVtt(SESSION, 'en', [{ startMs: 0, endMs: 1_000, text: 'a --> b <c> & d' }]);
    expect(vtt).toContain('a --&gt; b &lt;c&gt; &amp; d');
    expect(validateWebVtt(vtt).valid).toBe(true);
  });

  it('rejects a stored VTT with an overlap or a backwards cue', () => {
    const overlap = 'WEBVTT\n\n1\n00:00:00.000 --> 00:00:05.000\none\n\n2\n00:00:04.000 --> 00:00:06.000\ntwo\n';
    expect(validateWebVtt(overlap)).toMatchObject({ valid: false });
    expect(validateWebVtt(overlap).errors.join(' ')).toContain('overlaps');
    const backwards = 'WEBVTT\n\n1\n00:00:05.000 --> 00:00:05.000\none\n';
    expect(validateWebVtt(backwards).valid).toBe(false);
    expect(validateWebVtt('not vtt').errors).toContain('missing WEBVTT signature');
  });
});

describe('transcript document contract', () => {
  it('parses the R2 shape the capture team writes', () => {
    const parsed = parseTranscriptDocument({
      schemaVersion: 1, sessionId: SESSION, language: 'en', source: 'asr', status: 'complete',
      generatedAt: 1_765_000_000_000,
      segments: [{ startMs: 0, endMs: 4_200, text: 'the ability to buy equity stakes' }],
    }, SESSION, 'en');
    expect(parsed?.segments).toEqual([{ startMs: 0, endMs: 4_200, text: 'the ability to buy equity stakes' }]);
    expect(parsed?.unofficial).toBe(true);
  });

  it('accepts snake_case segment columns from a direct D1 export', () => {
    const parsed = parseTranscriptDocument({
      schemaVersion: 1, sessionId: SESSION, language: 'fr', source: 'asr', generatedAt: 1,
      segments: [{ start_ms: 1_000, end_ms: 2_000, text: 'bonjour' }],
    }, SESSION, 'fr');
    expect(parsed?.segments).toEqual([{ startMs: 1_000, endMs: 2_000, text: 'bonjour' }]);
  });

  it('refuses a document for another session, another language or an unknown schema', () => {
    const base = { schemaVersion: 1, sessionId: SESSION, language: 'en', source: 'asr', generatedAt: 1, segments: [{ startMs: 0, endMs: 1, text: 'x' }] };
    expect(parseTranscriptDocument(base, '1:2026-01-01', 'en')).toBeNull();
    expect(parseTranscriptDocument({ ...base, language: 'fr' }, SESSION, 'en')).toBeNull();
    expect(parseTranscriptDocument({ ...base, schemaVersion: 2 }, SESSION, 'en')).toBeNull();
    expect(parseTranscriptDocument({ ...base, source: 'guess' }, SESSION, 'en')).toBeNull();
  });

  it('keeps the storage keys in one place', () => {
    expect(captionTranscriptKey(SESSION, 'en')).toBe(`parlvu/captions/v1/${SESSION}/en/transcript.json`);
    expect(captionVttKey(SESSION, 'fr')).toBe(`parlvu/captions/v1/${SESSION}/fr/transcript.vtt`);
  });
});

describe('track selection and language toggle', () => {
  const tracks = [
    { language: 'en' as const, status: 'complete' as const, source: 'asr' as const, updatedAt: 1 },
    { language: 'fr' as const, status: 'complete' as const, source: 'asr' as const, updatedAt: 2 },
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
});

describe('follow mode', () => {
  it('pauses on a manual scroll and only resumes on an explicit resume', () => {
    expect(followReducer('following', 'user-scroll')).toBe('paused');
    expect(followReducer('paused', 'user-scroll')).toBe('paused');
    expect(followReducer('paused', 'resume')).toBe('following');
    expect(followReducer('following', 'pause')).toBe('paused');
    expect(followReducer('following', 'resume')).toBe('following');
  });

  it('does not scroll while paused', () => {
    expect(scrollTarget('following', 4)).toBe(4);
    expect(scrollTarget('paused', 4)).toBeNull();
    expect(scrollTarget('following', -1)).toBeNull();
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
    expect(activeSegmentIndex([], 5)).toBe(-1);
  });

  it('maps a Toronto wall clock to the player timeline and reads #t offsets', () => {
    expect(torontoWallClockMs('2026-12-07T11:00:56')).toBe(Date.UTC(2026, 11, 7, 16, 0, 56));
    expect(torontoWallClockMs('not a time')).toBeNull();
    expect(playerOffsetMs('#t=754')).toBe(754_000);
    expect(playerOffsetMs('#t=754.5s')).toBe(754_500);
    expect(playerOffsetMs('#t=nope')).toBeNull();
  });
});

describe('D1 + R2 read states', () => {
  it('reports no track as not-available, not as no proceedings', async () => {
    const h = harness();
    try {
      const result = await loadParlvuCaptions({ db: h.db, sessionId: SESSION, uiLanguage: 'en', now: 1_765_000_000_000 });
      expect(result.read.state).toBe('not-available');
      expect(result.toggle).toEqual([]);
    } finally {
      h.close();
    }
  });

  it('reports a pending track without inventing segments', async () => {
    const h = harness();
    try {
      h.insertTrack('en', 'pending');
      const result = await loadParlvuCaptions({ db: h.db, sessionId: SESSION, uiLanguage: 'en' });
      expect(result.read).toMatchObject({ state: 'pending', language: 'en' });
      expect(captionJsonBody(SESSION, result)).toMatchObject({ available: false, status: 'pending', segments: [] });
    } finally {
      h.close();
    }
  });

  it('returns a degraded state when the caption tables cannot be read', async () => {
    const state = testD1({ schema: 'CREATE TABLE unrelated (id TEXT);' });
    try {
      const tracks = await readCaptionTracks(state.db, SESSION);
      expect(tracks).toBeNull();
      const result = await loadParlvuCaptions({ db: state.db, sessionId: SESSION, uiLanguage: 'en' });
      expect(result.read).toMatchObject({ state: 'degraded', reason: 'storage' });
    } finally {
      state.close();
    }
  });

  it('serves a complete track from D1 segments and generates valid VTT', async () => {
    const h = harness();
    try {
      h.insertTrack('en', 'complete');
      h.insertSegment('en', 1, 0, 4_000, 'the ability to buy equity stakes');
      h.insertSegment('en', 2, 4_000, 8_000, 'a second cue');
      const result = await loadParlvuCaptions({ db: h.db, sessionId: SESSION, uiLanguage: 'en' });
      expect(result.read.state).toBe('ready');
      if (result.read.state !== 'ready') throw new Error('expected ready');
      expect(result.read.vttSource).toBe('generated');
      expect(validateWebVtt(result.read.vtt).valid).toBe(true);
      expect(result.read.transcript.segments).toHaveLength(2);
      expect(captionEtag(result.read)).toContain('parlvu-v1-en');
    } finally {
      h.close();
    }
  });

  it('prefers a valid stored VTT and falls back when the stored one is malformed', async () => {
    const h = harness();
    try {
      h.insertTrack('en', 'complete');
      h.insertSegment('en', 1, 0, 4_000, 'from D1');
      const valid = buildWebVtt(SESSION, 'en', [{ startMs: 0, endMs: 4_000, text: 'from R2' }]);
      const good = await loadParlvuCaptions({ db: h.db, bucket: bucket({ [captionVttKey(SESSION, 'en')]: valid }), sessionId: SESSION, uiLanguage: 'en' });
      expect(good.read).toMatchObject({ state: 'ready', vttSource: 'stored' });
      if (good.read.state === 'ready') expect(good.read.vtt).toContain('from R2');

      const bad = await loadParlvuCaptions({
        db: h.db, bucket: bucket({ [captionVttKey(SESSION, 'en')]: 'WEBVTT\n\n1\n00:00:05.000 --> 00:00:04.000\nbackwards\n' }),
        sessionId: SESSION, uiLanguage: 'en',
      });
      expect(bad.read).toMatchObject({ state: 'ready', vttSource: 'generated' });
      if (bad.read.state === 'ready') expect(validateWebVtt(bad.read.vtt).valid).toBe(true);
    } finally {
      h.close();
    }
  });

  it('reads the R2 transcript document and offers both languages', async () => {
    const h = harness();
    try {
      h.insertTrack('en', 'complete');
      h.insertTrack('fr', 'complete');
      const doc = {
        schemaVersion: 1, sessionId: SESSION, language: 'fr', source: 'asr', generatedAt: 1_765_000_000_000,
        segments: [{ startMs: 0, endMs: 2_000, text: 'bonjour' }],
      };
      const result = await loadParlvuCaptions({
        db: h.db, bucket: bucket({ [captionTranscriptKey(SESSION, 'fr')]: JSON.stringify(doc) }),
        sessionId: SESSION, requestedLanguage: 'fr', uiLanguage: 'en',
      });
      expect(result.toggle).toEqual(['en', 'fr']);
      expect(result.read).toMatchObject({ state: 'ready', language: 'fr' });
      if (result.read.state === 'ready') expect(result.read.transcript.segments[0].text).toBe('bonjour');
    } finally {
      h.close();
    }
  });
});

describe('public surface', () => {
  it('matches the page and both data files, and refuses anything else', () => {
    expect(matchParlvuPublicPath('/en/parlvu/46229:2026-12-07')).toMatchObject({ kind: 'page', uiLanguage: 'en' });
    expect(matchParlvuPublicPath('/fr/parlvu/46229%3A2026-12-07/transcript.vtt')).toMatchObject({ kind: 'vtt', sessionId: SESSION });
    expect(matchParlvuPublicPath('/en/parlvu/46229:2026-12-07/transcript.json')).toMatchObject({ kind: 'json' });
    expect(matchParlvuPublicPath('/en/parlvu/not-a-session')).toBeNull();
    expect(matchParlvuPublicPath('/en/parlvu/46229:2026-12-07/extra')).toBeNull();
  });

  it('serves a cacheable VTT and transcript JSON for a ready track', async () => {
    const h = harness();
    try {
      h.insertTrack('en', 'complete');
      h.insertSegment('en', 1, 0, 4_000, 'the ability to buy equity stakes');
      const env = { PROCUREMENT_DB: h.db, PARLVU_CAPTIONS: bucket() } as unknown as AppEnv;
      const match = matchParlvuPublicPath('/en/parlvu/46229:2026-12-07/transcript.vtt');
      if (!match) throw new Error('expected match');
      const vtt = await parlvuDataResponse(env, match, new Request('https://civicsignal.test/en/parlvu/46229:2026-12-07/transcript.vtt'));
      expect(vtt.status).toBe(200);
      expect(vtt.headers.get('Content-Type')).toBe('text/vtt; charset=utf-8');
      expect(vtt.headers.get('Cache-Control')).toContain('public');
      const body = await vtt.text();
      expect(validateWebVtt(body).valid).toBe(true);

      const jsonMatch = matchParlvuPublicPath('/en/parlvu/46229:2026-12-07/transcript.json');
      if (!jsonMatch) throw new Error('expected json match');
      const json = await parlvuDataResponse(env, jsonMatch, new Request('https://civicsignal.test/en/parlvu/46229:2026-12-07/transcript.json'));
      expect(json.status).toBe(200);
      const transcript = JSON.parse(await json.text()) as { segments: unknown[]; unofficial: boolean; vttUrl: string };
      expect(transcript.segments).toHaveLength(1);
      expect(transcript.unofficial).toBe(true);
      expect(transcript.vttUrl).toBe('/en/parlvu/46229%3A2026-12-07/transcript.vtt?track=en');
    } finally {
      h.close();
    }
  });

  it('answers with an honest unavailable state and no caching', async () => {
    const h = harness();
    try {
      const env = { PROCUREMENT_DB: h.db, PARLVU_CAPTIONS: bucket() } as unknown as AppEnv;
      for (const kind of ['vtt', 'json'] as const) {
        const match = matchParlvuPublicPath(`/en/parlvu/46229:2026-12-07/transcript.${kind}`);
        if (!match) throw new Error('expected match');
        const response = await parlvuDataResponse(env, match, new Request(`https://civicsignal.test/en/parlvu/46229:2026-12-07/transcript.${kind}`));
        expect(response.status).toBe(404);
        expect(response.headers.get('X-CivicSignal-Captions')).toBe('not-available');
        expect(response.headers.get('Cache-Control')).toBe('no-store');
      }
    } finally {
      h.close();
    }
  });
});

describe('migration 0017', () => {
  it('creates the caption tables, constraints and timeline index', () => {
    const h = harness();
    try {
      const names = h.sqlite.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','index')").all()
        .map((row) => String(row.name));
      expect(names).toEqual(expect.arrayContaining([
        'parlvu_caption_track', 'parlvu_caption_segment',
        'idx_parlvu_caption_segment_timeline', 'idx_parlvu_caption_track_status',
      ]));
      const columns = h.sqlite.prepare('PRAGMA table_info(parlvu_caption_track)').all().map((row) => String(row.name));
      expect(columns).toEqual([
        'id', 'session_id', 'language', 'status', 'source', 'model', 'model_version',
        'transcript_key', 'vtt_key', 'started_at', 'completed_at', 'updated_at',
      ]);
      expect(() => h.sqlite.prepare(`INSERT INTO parlvu_caption_segment
        (id, session_id, language, seq, start_ms, end_ms, text, created_at) VALUES ('x', ?, 'en', 1, 5, 5, 'x', 0)`).run(SESSION))
        .toThrow();
    } finally {
      h.close();
    }
  });
});
