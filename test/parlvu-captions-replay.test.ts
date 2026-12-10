/**
 * Live-path replay on real audio, at 1x. Gated: it needs the public network
 * and a Cloudflare OAuth token, so it only runs when PARLVU_REPLAY=1.
 *
 *   PARLVU_REPLAY=1 bun run test test/parlvu-captions-replay.test.ts
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parsePlayerPage } from '../src/parlvu/parse';
import { parseMediaPlaylist, resolvePlaylistUri, variantPlaylistUri } from '../src/parlvu/caption-geometry';
import { captureStep, startRun, torontoLocalEpoch, type CaptureDeps, type CaptureEnv } from '../services/parlvu-captions/capture';
import { base64, type AsrProvider } from '../services/parlvu-captions/provider';
import { testD1 } from './helpers/d1';

const SCHEMA = readFileSync('services/parlvu-captions/migrations/0001_captions.sql', 'utf8')
  + readFileSync('services/parlvu-captions/migrations/0002_utterances.sql', 'utf8')
  + readFileSync('services/parlvu-captions/migrations/0003_live_end.sql', 'utf8');

function memoryBucket() {
  const objects = new Map<string, Uint8Array>();
  return {
    async put(key: string, value: string | ArrayBuffer | Uint8Array) {
      objects.set(key, typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value as ArrayBuffer));
    },
    async get(key: string) { const bytes = objects.get(key); return bytes ? { json: async () => JSON.parse(new TextDecoder().decode(bytes)) } : null; },
    async head(key: string) { return objects.has(key) ? {} : null; },
    async delete() { /* unused */ },
  };
}

const run = process.env.PARLVU_REPLAY === '1' ? describe : describe.skip;

run('live replay: HoC Sitting No. 181, first 3 minutes at 1x', () => {
  it('publishes incrementally with bounded latency and no duplicates', async () => {
    const cfg = JSON.parse(readFileSync(`${process.env.HOME}/Library/Preferences/cloudflare/config/default.json`, 'utf8')) as { oauth_token: string };
    const eventId = '46265';
    const eventDate = '2026-12-08';
    const playerUrl = `https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2/20261208/-1/${eventId}`;
    const headers = { 'user-agent': 'Mozilla/5.0 (compatible; CivicSignal/0.1; workspace captions)' };
    const page = await (await fetch(playerUrl, { headers })).text();
    const parsed = parsePlayerPage(page);
    if (!parsed?.mediaStartTime) throw new Error('ParlVu player page is missing its clock.');
    const stream = parsed.availableStreams.find((entry) => entry.audioOnly && entry.language === 'fl');
    if (!stream) throw new Error('No floor audio stream.');
    const masterUrl = stream.url;
    const master = await (await fetch(masterUrl, { headers })).text();
    const variant = variantPlaylistUri(master);
    const mediaUrl = variant ? resolvePlaylistUri(masterUrl, variant) : masterUrl;
    const mediaText = await (await fetch(mediaUrl, { headers })).text();
    const playlist = parseMediaPlaylist(mediaText);

    const started = Date.now();
    const wallStart = started;
    const sourceStart = torontoLocalEpoch(parsed.mediaStartTime);

    const provider: AsrProvider = {
      id: '@cf/openai/whisper-large-v3-turbo',
      async transcribe(audio: Uint8Array) {
        for (let attempt = 1; attempt <= 3; attempt++) {
          const response = await fetch('https://api.cloudflare.com/client/v4/accounts/ad5ec479b9a421faa2ed06c3d1c2b23a/ai/run/@cf/openai/whisper-large-v3-turbo', {
            method: 'POST',
            headers: { authorization: `Bearer ${cfg.oauth_token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ audio: base64(audio), vad_filter: true }),
          });
          if (response.ok) {
            const result = await response.json() as any;
            return {
              text: String(result.result.text ?? '').trim(),
              language: result.result.transcription_info?.language ?? null,
              languageProbability: result.result.transcription_info?.language_probability ?? null,
              durationSec: result.result.transcription_info?.duration ?? null,
              speechSec: result.result.transcription_info?.duration_after_vad ?? null,
              utterances: (result.result.segments ?? []).map((segment: any) => ({ startSec: segment.start, endSec: segment.end, text: segment.text.trim() })),
              avgLogprob: null, noSpeechProb: null, neurons: result.result.usage?.neurons ?? null,
            };
          }
          await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
        }
        throw new Error('ASR failed');
      },
    };

    const elapsed = () => Date.now() - wallStart;
    const fakeNow = () => sourceStart + elapsed() + 30_000; // 30 s encoder delay
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === playerUrl) return new Response(page, { status: 200 });
      if (url === mediaUrl) {
        const visible = playlist.segments.filter((segment) =>
          playlist.segments.slice(0, playlist.segments.indexOf(segment) + 1).reduce((sum, entry) => sum + entry.durationMs, 0) <= elapsed() + 30_000);
        const body = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:10', '#EXT-X-MEDIA-SEQUENCE:0',
          ...visible.flatMap((segment) => [`#EXTINF:${segment.durationMs / 1000},`, segment.uri])].join('\n');
        return new Response(body, { status: 200 });
      }
      return fetch(url, { headers });
    }) as typeof fetch;

    const env = {
      CAPTIONS_DB: testD1({ schema: SCHEMA }).db, CAPTIONS: memoryBucket(), AI: {}, PARLVU_CAPTIONS: 'on',
    } as unknown as CaptureEnv;
    const deps: CaptureDeps = { fetch: fetchImpl, now: fakeNow, provider, playerUrl: () => playerUrl };

    const stored = await startRun(env, { contentEntityId: eventId, eventDate, mode: 'live' }, deps);
    let firstPublishedAt: number | null = null;
    while (elapsed() < 180_000) {
      const result = await captureStep(env, stored.id, { limit: 40, live: true }, deps);
      if (result.published > 0 && firstPublishedAt === null) firstPublishedAt = elapsed();
      await new Promise((resolve) => setTimeout(resolve, 10_000));
    }
    const rows = await env.CAPTIONS_DB.prepare('SELECT sequence, end_ms, published_at FROM caption_segment WHERE run_id = ? ORDER BY sequence')
      .bind(stored.id).all<{ sequence: number; end_ms: number; published_at: number }>();
    const sequences = rows.results.map((row) => row.sequence);
    // End-to-end lag: publication against the moment the audio's timeline ended
    // (a segment is only ever in a playlist after it finished).
    const lags = rows.results.map((row) => row.published_at - (sourceStart + row.end_ms)).sort((a, b) => a - b);
    const p50 = lags[Math.floor(lags.length * 0.5)] ?? 0;
    const p95 = lags[Math.floor(lags.length * 0.95)] ?? 0;
    console.log(JSON.stringify({ published: sequences.length, firstCaptionAtMs: firstPublishedAt, p50, p95, max: lags.at(-1) ?? 0 }));
    expect(sequences.length).toBeGreaterThan(3);
    expect(new Set(sequences).size).toBe(sequences.length);
    expect(p95).toBeLessThan(180_000);
  }, 600_000);
});