import { readFile } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prepareParlvuSitting } from '../src/routes/parlvu';
import type { Env } from '../src/types';

/**
 * The completed sitting that answered 503 on the live host, replayed against a
 * real Workerd D1 database instead of the in-memory SQLite adapter:
 *
 *   GET /workspaces/<ws>/live/answer?date=2026-12-09
 *
 * The rows are shaped from production (HoC Sitting No. 182, a complete Floor
 * caption run) and discovery is stubbed to an empty publisher list, so nothing
 * here depends on ParlVu being reachable. The route must still answer 200 with
 * honest coverage: the transcript reaches published_through_ms and that is
 * below the sitting's audio, so the answer is partial, never complete.
 */

const NAME = 'parlvu-sitting-completed-workerd';
const DATE = '2026-12-09';
const EVENT = '46266';
const RUN = `${EVENT}:${DATE}:fl`;
// 2026-12-10 10:00 America/Toronto: the morning after the sitting.
const NOW = Date.parse('2026-12-10T15:00:00Z');
const SITTING_END = Date.parse('2026-12-09T22:07:18Z');
const MEDIA_START = '2026-12-09T14:01:02';
const ACTUAL_START = '2026-12-09T14:01:32';
const ACTUAL_END = '2026-12-09T17:07:18';
const PLAYER = 'https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2?fk=13721525';
const PUBLISHED_THROUGH_MS = 11_088_210;
// actual_end_at - actual_start_at: 3 h 5 min 46 s.
const SITTING_AUDIO_MS = 11_146_000;

// The tables this read path touches, not the whole corpus schema.
const CIVIC_MIGRATIONS = [
  '0001_init.sql', '0014_parlvu_live.sql', '0015_parlvu_event_times.sql', '0016_parlvu_supersession_retention.sql',
];

/** Production-shaped passages; the last one ends exactly at the published edge. */
const SEGMENTS = [
  { seq: 1, startMs: 31_000, endMs: 96_000,
    text: 'The House will now proceed to the consideration of the bill before it.' },
  { seq: 2, startMs: 900_000, endMs: 980_000,
    text: 'Does the minister agree that the housing program is failing the families it was meant to serve?' },
  { seq: 3, startMs: 1_200_000, endMs: 1_290_000,
    text: 'The government has introduced a bill to require a report on affordability and social housing across Canada.' },
  { seq: 4, startMs: 3_600_000, endMs: 3_680_000,
    text: 'The member asked about the cost of rents and the budget for health care in the province.' },
  { seq: 5, startMs: 7_200_000, endMs: 7_280_000,
    text: 'I believe the committee should recommend that the program continue with funding for the jobs it supports.' },
  { seq: 6, startMs: 11_000_000, endMs: PUBLISHED_THROUGH_MS,
    text: 'In conclusion, the government will support the amendment and the report of the committee.' },
];

/**
 * D1 has no multi-statement prepare, so split a migration on its semicolons.
 * Full-line comments are dropped first: their prose contains semicolons that
 * would otherwise cut a statement in half.
 */
function statements(ddl: string): string[] {
  return ddl.split('\n').filter((line) => !line.trimStart().startsWith('--')).join('\n')
    .split(';').map((statement) => statement.trim()).filter(Boolean);
}

async function applySql(db: D1Database, ddl: string): Promise<void> {
  await db.batch(statements(ddl).map((statement) => db.prepare(statement)));
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('completed sitting answer in Workerd D1', () => {
  let worker: Miniflare;
  let civic: D1Database;
  let captions: D1Database;

  beforeAll(async () => {
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name: NAME, compatibilityDate: '2026-10-22',
      env: {
        CIVIC_DB: { type: 'd1', id: `${NAME}-civic`, dev: { remote: false } },
        CAPTIONS_DB: { type: 'd1', id: `${NAME}-captions`, dev: { remote: false } },
      },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    civic = await worker.getD1Database('CIVIC_DB', NAME);
    captions = await worker.getD1Database('CAPTIONS_DB', NAME);

    for (const file of CIVIC_MIGRATIONS) await applySql(civic, await readFile(`migrations/${file}`, 'utf8'));
    await applySql(captions, await readFile(new URL('./fixtures/parlvu/captions-capture-schema.sql', import.meta.url), 'utf8'));

    await civic.batch([
      civic.prepare(`INSERT INTO parlvu_live_session
        (id, content_entity_id, event_date, title, channel_kind, player_url, status, media_start_at,
         actual_start_at, actual_end_at, discovered_at, last_seen_at, updated_at)
        VALUES (?, ?, ?, 'HoC Sitting No. 182', 'chamber', ?, 'adjourned', ?, ?, ?, ?, ?, ?)`)
        .bind(`${EVENT}:${DATE}`, EVENT, DATE, PLAYER, MEDIA_START, ACTUAL_START, ACTUAL_END,
          SITTING_END, SITTING_END, SITTING_END),
    ]);
    await captions.batch([
      captions.prepare(`INSERT INTO caption_run
        (id, content_entity_id, event_date, title, track, mode, player_url, playlist_url, media_start_at,
         pre_roll_ms, model, status, audio_ms, speech_ms, segments, first_published_at,
         published_through_ms, updated_at, ended_at)
        VALUES (?, ?, ?, 'HoC Sitting No. 182', 'fl', 'live', ?, 'https://example.test/playlist.m3u8', ?,
          30000, '@cf/openai/whisper', 'complete', 19424860, ?, 1098, ?, ?, ?, ?)`)
        .bind(RUN, EVENT, DATE, PLAYER, ACTUAL_START, PUBLISHED_THROUGH_MS,
          SITTING_END - 19_000_000, PUBLISHED_THROUGH_MS, SITTING_END, SITTING_END),
      ...SEGMENTS.map((segment) => captions.prepare(`INSERT INTO caption_segment
        (id, run_id, sequence, source_start_ms, source_end_ms, start_ms, end_ms, language, text,
         audio_sha256, model, avg_logprob, no_speech_prob, observed_at, published_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'en', ?, ?, '@cf/openai/whisper', -0.2, 0.01, ?, ?)`)
        .bind(`${RUN}:${segment.seq}`, RUN, segment.seq, segment.startMs, segment.endMs,
          segment.startMs, segment.endMs, segment.text, `sha-${segment.seq}`,
          SITTING_END - 19_000_000 + segment.endMs, SITTING_END - 19_000_000 + segment.endMs)),
    ]);
  });

  afterAll(async () => { await worker?.dispose(); });

  it('answers 200 with partial coverage at the published edge, not a 503', async () => {
    const url = new URL(`https://api.local/api/parlvu/sitting/${DATE}`);
    const handler = prepareParlvuSitting(url, { now: () => NOW, fetchText: async () => '{"Weeks":[]}' });
    if (!handler) throw new Error('Expected the sitting route to match.');
    const env = { PARLVU_PREVIEW: 'on', CIVIC_DB: civic, CAPTIONS_DB: captions } as unknown as Env;

    const response = await handler(env, new Request(url));
    expect(response.status).toBe(200);
    const body = await response.json() as any;

    expect(body).toMatchObject({
      date: DATE, resolvedFrom: 'date', state: 'ended-awaiting-hansard',
      sittingNumber: 182, chamber: 'house', captions: { unavailable: false },
    });
    // The transcript is measured at the published edge, never above it.
    expect(body.coverage.transcribedMs).toBe(PUBLISHED_THROUGH_MS);
    expect(body.coverage.transcribedMs).toBe(body.liveEdge.ms);
    expect(body.coverage.transcribedMs).toBeLessThanOrEqual(body.coverage.audioMs);
    expect(body.coverage.audioMs).toBe(SITTING_AUDIO_MS);
    // 11 088 210 / 11 146 000 is below the complete ratio: say partial.
    expect(body.coverage.complete).toBe(false);
    expect(body.coverage.partial).toBe(true);
    expect(body.coverage.percent).toBeLessThan(1);
    expect(body.highlights.length).toBeGreaterThan(0);
    expect(body.highlights.every((highlight: { transcript: string }) => highlight.transcript === 'asr')).toBe(true);
  });
});
