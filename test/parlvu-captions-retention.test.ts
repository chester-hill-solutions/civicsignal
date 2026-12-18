import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  audioKey, manifestKeyFor, transcriptKey, vttKeyFor,
} from '../services/parlvu-captions/capture';
import {
  PRUNE_SEGMENT_BATCH, TRANSCRIPT_TTL_HOURS, pruneExpiredTranscripts, ttlMs,
  type RetentionEnv,
} from '../services/parlvu-captions/retention';
import { loadParlvuCaptions } from '../src/parlvu/captions.server';
import { testD1 } from './helpers/d1';

const CAPTIONS_SCHEMA = readFileSync('services/parlvu-captions/migrations/0001_captions.sql', 'utf8')
  + readFileSync('services/parlvu-captions/migrations/0002_utterances.sql', 'utf8')
  + readFileSync('services/parlvu-captions/migrations/0003_live_end.sql', 'utf8');

// The Home auth database the clips and excerpts live in (test/policy-file-citation.test.ts
// builds the same schema through Miniflare; this suite reads the same migration files).
const AUTH_SCHEMA = ['0001_browser_auth.sql', '0002_workspace_membership.sql',
  '0003_workspace_policy_files.sql', '0019_policy_file_clips.sql']
  .map((file) => readFileSync(`services/home/auth-migrations/${file}`, 'utf8')).join('\n');

const NOW = Date.parse('2026-12-10T15:00:00Z');
const HOUR = 3_600_000;
const MODEL = 'test-asr';
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const SHA_C = 'c'.repeat(64);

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
      return {
        json: async () => JSON.parse(new TextDecoder().decode(bytes)),
        text: async () => new TextDecoder().decode(bytes),
      };
    },
    async head(key: string) { return objects.has(key) ? {} : null; },
    async delete(keys: string | string[]) {
      for (const key of Array.isArray(keys) ? keys : [keys]) objects.delete(key);
    },
  };
}

type MemoryBucket = ReturnType<typeof memoryBucket>;

function harness() {
  const d1 = testD1({ schema: CAPTIONS_SCHEMA });
  const bucket = memoryBucket();
  const env = { CAPTIONS_DB: d1.db, CAPTIONS: bucket } as unknown as RetentionEnv;
  return { d1, bucket, env };
}

interface RunSeed {
  id?: string;
  status?: string;
  segments?: number;
  updatedAt?: number;
  endedAt?: number | null;
  vttKey?: string | null;
}

async function insertRun(db: D1Database, seed: RunSeed = {}): Promise<string> {
  const id = seed.id ?? '46265:2026-12-08:fl';
  const [contentEntityId, eventDate, track] = id.split(':');
  const updatedAt = seed.updatedAt ?? NOW - HOUR;
  const endedAt = seed.endedAt === undefined ? updatedAt : seed.endedAt;
  await db.prepare(`INSERT INTO caption_run (
      id, content_entity_id, event_date, title, track, mode, player_url, playlist_url, media_start_at,
      pre_roll_ms, model, status, updated_at, ended_at, vtt_key, manifest_key, segments,
      published_through_ms, audio_ms
    ) VALUES (?, ?, ?, 'HoC Sitting No. 181', ?, 'live', 'https://parlvu.parl.gc.ca/player',
      'https://cdn.example/playlist.m3u8', '2026-12-08T10:00:00', 30000, ?, ?, ?, ?, ?, ?, ?, 1000, 1000)`)
    .bind(id, contentEntityId, eventDate, track, MODEL, seed.status ?? 'complete', updatedAt, endedAt,
      seed.vttKey === undefined ? vttKeyFor(contentEntityId, track as 'fl' | 'en' | 'fr') : seed.vttKey,
      manifestKeyFor(contentEntityId, track as 'fl' | 'en' | 'fr'), seed.segments ?? 0).run();
  return id;
}

async function insertSegment(db: D1Database, runId: string, sequence: number, sha: string): Promise<void> {
  await db.prepare(`INSERT INTO caption_segment (
      id, run_id, sequence, source_start_ms, source_end_ms, start_ms, end_ms, language, text,
      audio_sha256, model, utterances_json, observed_at, published_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'en', ?, ?, ?, NULL, ?, ?)`)
    .bind(`${runId}:${sequence}`, runId, sequence, sequence * 10_000, (sequence + 1) * 10_000,
      sequence * 10_000, (sequence + 1) * 10_000, `text ${sequence}`, sha, MODEL, NOW, NOW).run();
}

async function insertClaim(db: D1Database, sha: string): Promise<void> {
  await db.prepare("INSERT INTO caption_asr_claim (audio_sha256, model, state, claimed_at) VALUES (?, ?, 'done', ?)")
    .bind(sha, MODEL, NOW).run();
}

async function seedObjects(bucket: MemoryBucket, shas: string[], vttKey: string | null): Promise<void> {
  for (const sha of shas) {
    await bucket.put(transcriptKey(MODEL, sha), JSON.stringify({ text: `asr ${sha}`, language: 'en' }));
    await bucket.put(audioKey(sha), new Uint8Array([1, 2, 3]));
  }
  if (vttKey) await bucket.put(vttKey, 'WEBVTT\n');
  await bucket.put(manifestKeyFor('46265', 'fl'), JSON.stringify({ runId: 'x', segments: shas.length }));
}

async function count(db: D1Database, sql: string, ...params: unknown[]): Promise<number> {
  const row = await db.prepare(sql).bind(...params as never[]).first<{ total: number }>();
  return row?.total ?? 0;
}

describe('ParlVu transcript retention', () => {
  it('prunes an expired run: segments, VTT, unreferenced ASR and claim; keeps audio, manifest and run', async () => {
    const h = harness();
    try {
      const runId = await insertRun(h.d1.db, { endedAt: NOW - 73 * HOUR, updatedAt: NOW - 73 * HOUR, segments: 2 });
      await insertSegment(h.d1.db, runId, 1, SHA_A);
      await insertSegment(h.d1.db, runId, 2, SHA_B);
      await insertClaim(h.d1.db, SHA_A);
      await insertClaim(h.d1.db, SHA_B);
      await seedObjects(h.bucket, [SHA_A, SHA_B], vttKeyFor('46265', 'fl'));

      const summary = await pruneExpiredTranscripts(h.env, { now: NOW });
      expect(summary).toMatchObject({ runs: 1, segments: 2, asrObjects: 2, claims: 2, vttObjects: 1, errors: 0 });
      expect(await count(h.d1.db, 'SELECT count(*) AS total FROM caption_segment WHERE run_id = ?', runId)).toBe(0);
      const row = await h.d1.db.prepare('SELECT vtt_key, manifest_key FROM caption_run WHERE id = ?').bind(runId)
        .first<{ vtt_key: string | null; manifest_key: string | null }>();
      expect(row?.vtt_key).toBeNull();
      expect(row?.manifest_key).toBe(manifestKeyFor('46265', 'fl'));
      expect(await count(h.d1.db, 'SELECT count(*) AS total FROM caption_run')).toBe(1);
      expect(h.bucket.objects.has(audioKey(SHA_A))).toBe(true);
      expect(h.bucket.objects.has(audioKey(SHA_B))).toBe(true);
      expect(h.bucket.objects.has(manifestKeyFor('46265', 'fl'))).toBe(true);
      expect(h.bucket.objects.has(transcriptKey(MODEL, SHA_A))).toBe(false);
      expect(h.bucket.objects.has(vttKeyFor('46265', 'fl'))).toBe(false);
      expect(await count(h.d1.db, 'SELECT count(*) AS total FROM caption_asr_claim')).toBe(0);
    } finally {
      h.d1.close();
    }
  });

  it('leaves a recent run untouched', async () => {
    const h = harness();
    try {
      const runId = await insertRun(h.d1.db, { endedAt: NOW - 2 * HOUR, updatedAt: NOW - 2 * HOUR, segments: 1 });
      await insertSegment(h.d1.db, runId, 1, SHA_C);
      await insertClaim(h.d1.db, SHA_C);
      await seedObjects(h.bucket, [SHA_C], vttKeyFor('46265', 'fl'));

      const summary = await pruneExpiredTranscripts(h.env, { now: NOW });
      expect(summary).toEqual({ runs: 0, segments: 0, asrObjects: 0, claims: 0, vttObjects: 0, errors: 0 });
      expect(await count(h.d1.db, 'SELECT count(*) AS total FROM caption_segment WHERE run_id = ?', runId)).toBe(1);
      expect(h.bucket.objects.has(transcriptKey(MODEL, SHA_C))).toBe(true);
      expect(await count(h.d1.db, 'SELECT count(*) AS total FROM caption_asr_claim')).toBe(1);
    } finally {
      h.d1.close();
    }
  });

  it('keeps an ASR object still referenced by a surviving segment', async () => {
    const h = harness();
    try {
      const oldRun = await insertRun(h.d1.db, { id: '46265:2026-12-08:fl', endedAt: NOW - 73 * HOUR, updatedAt: NOW - 73 * HOUR, segments: 1 });
      const recentRun = await insertRun(h.d1.db, { id: '46266:2026-12-08:fl', endedAt: NOW - HOUR, updatedAt: NOW - HOUR, segments: 1 });
      await insertSegment(h.d1.db, oldRun, 1, SHA_A);
      await insertSegment(h.d1.db, recentRun, 1, SHA_A);
      await insertClaim(h.d1.db, SHA_A);
      await seedObjects(h.bucket, [SHA_A], null);

      const summary = await pruneExpiredTranscripts(h.env, { now: NOW });
      expect(summary).toMatchObject({ runs: 1, segments: 1, asrObjects: 0, claims: 0 });
      expect(h.bucket.objects.has(transcriptKey(MODEL, SHA_A))).toBe(true);
      expect(await count(h.d1.db, 'SELECT count(*) AS total FROM caption_asr_claim')).toBe(1);
      expect(await count(h.d1.db, 'SELECT count(*) AS total FROM caption_segment WHERE run_id = ?', recentRun)).toBe(1);
    } finally {
      h.d1.close();
    }
  });

  it('cannot touch clip excerpts or clip metadata in the Home auth database', async () => {
    const h = harness();
    const auth = testD1({ schema: AUTH_SCHEMA });
    try {
      await auth.db.batch([
        auth.db.prepare("INSERT INTO workspace(id, name) VALUES ('workspace-a', 'Research')"),
        auth.db.prepare("INSERT INTO user(id, name, email) VALUES ('owner', 'Owner', 'owner@example.com')"),
        auth.db.prepare("INSERT INTO policy_file(workspace_id, id, title, created_by) VALUES ('workspace-a', 'file-1', 'ParlVu file', 'owner')"),
        auth.db.prepare(`INSERT INTO policy_file_clip(id, workspace_id, file_id, session_key, channel, official_url,
            in_ms, out_ms, clock_source, asr_offset_ms, note, author_id, created_at, operation_id, transcript_available)
          VALUES ('clip-1', 'workspace-a', 'file-1', 'hoc-2026-12-08', 'HoC Sitting No. 181',
            'https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2', 1000, 4000, 'asr', 0,
            'Minister on the clause', 'owner', 1, 'operation-1', 1)`),
        auth.db.prepare(`INSERT INTO policy_file_clip_excerpt(id, clip_id, language, track, start_ms, end_ms, text, created_at)
          VALUES ('excerpt-1', 'clip-1', 'en', 'fl', 1000, 4000, 'The minister said the thing.', 1)`),
      ]);
      const runId = await insertRun(h.d1.db, { endedAt: NOW - 73 * HOUR, updatedAt: NOW - 73 * HOUR, segments: 1 });
      await insertSegment(h.d1.db, runId, 1, SHA_A);
      await seedObjects(h.bucket, [SHA_A], vttKeyFor('46265', 'fl'));

      await pruneExpiredTranscripts(h.env, { now: NOW });

      expect(await auth.db.prepare("SELECT id, channel FROM policy_file_clip WHERE id = 'clip-1'").first())
        .toEqual({ id: 'clip-1', channel: 'HoC Sitting No. 181' });
      expect(await auth.db.prepare("SELECT clip_id, text FROM policy_file_clip_excerpt WHERE id = 'excerpt-1'").first())
        .toEqual({ clip_id: 'clip-1', text: 'The minister said the thing.' });
    } finally {
      auth.close();
      h.d1.close();
    }
  });

  it('is idempotent: a second prune deletes nothing and does not throw', async () => {
    const h = harness();
    try {
      const runId = await insertRun(h.d1.db, { endedAt: NOW - 73 * HOUR, updatedAt: NOW - 73 * HOUR, segments: 1 });
      await insertSegment(h.d1.db, runId, 1, SHA_A);
      await insertClaim(h.d1.db, SHA_A);
      await seedObjects(h.bucket, [SHA_A], vttKeyFor('46265', 'fl'));

      expect(await pruneExpiredTranscripts(h.env, { now: NOW })).toMatchObject({ segments: 1, vttObjects: 1 });
      await expect(pruneExpiredTranscripts(h.env, { now: NOW }))
        .resolves.toEqual({ runs: 0, segments: 0, asrObjects: 0, claims: 0, vttObjects: 0, errors: 0 });
    } finally {
      h.d1.close();
    }
  });

  it('is bounded: one invocation removes one batch and a later invocation continues', async () => {
    const h = harness();
    try {
      const total = PRUNE_SEGMENT_BATCH + 1;
      const runId = await insertRun(h.d1.db, { endedAt: NOW - 73 * HOUR, updatedAt: NOW - 73 * HOUR, segments: total });
      for (let sequence = 1; sequence <= total; sequence++) {
        await insertSegment(h.d1.db, runId, sequence, sequence.toString(16).padStart(64, '0'));
      }
      await h.bucket.put(vttKeyFor('46265', 'fl'), 'WEBVTT\n');

      const first = await pruneExpiredTranscripts(h.env, { now: NOW });
      expect(first.segments).toBe(PRUNE_SEGMENT_BATCH);
      expect(await count(h.d1.db, 'SELECT count(*) AS total FROM caption_segment WHERE run_id = ?', runId))
        .toBe(total - PRUNE_SEGMENT_BATCH);
      expect((await h.d1.db.prepare('SELECT vtt_key FROM caption_run WHERE id = ?').bind(runId)
        .first<{ vtt_key: string | null }>())?.vtt_key).not.toBeNull();

      const second = await pruneExpiredTranscripts(h.env, { now: NOW });
      expect(second.segments).toBe(total - PRUNE_SEGMENT_BATCH);
      expect(await count(h.d1.db, 'SELECT count(*) AS total FROM caption_segment WHERE run_id = ?', runId)).toBe(0);
      expect((await h.d1.db.prepare('SELECT vtt_key FROM caption_run WHERE id = ?').bind(runId)
        .first<{ vtt_key: string | null }>())?.vtt_key).toBeNull();
    } finally {
      h.d1.close();
    }
  });

  it('defaults to 72 h and honours the env override with a safe fallback', async () => {
    expect(TRANSCRIPT_TTL_HOURS).toBe(72);
    expect(ttlMs({})).toBe(72 * HOUR);
    expect(ttlMs({ PARLVU_TRANSCRIPT_TTL_HOURS: '1' })).toBe(HOUR);
    expect(ttlMs({ PARLVU_TRANSCRIPT_TTL_HOURS: 'not-a-number' })).toBe(72 * HOUR);
    expect(ttlMs({ PARLVU_TRANSCRIPT_TTL_HOURS: '0' })).toBe(72 * HOUR);

    const h = harness();
    try {
      const overridden = await insertRun(h.d1.db, { id: '46266:2026-12-08:fl', endedAt: NOW - 2 * HOUR, updatedAt: NOW - 2 * HOUR, segments: 1 });
      await insertSegment(h.d1.db, overridden, 1, SHA_A);
      await pruneExpiredTranscripts({ ...h.env, PARLVU_TRANSCRIPT_TTL_HOURS: '1' }, { now: NOW });
      expect(await count(h.d1.db, 'SELECT count(*) AS total FROM caption_segment WHERE run_id = ?', overridden)).toBe(0);

      const invalid = await insertRun(h.d1.db, { id: '46267:2026-12-08:fl', endedAt: NOW - 2 * HOUR, updatedAt: NOW - 2 * HOUR, segments: 1 });
      await insertSegment(h.d1.db, invalid, 1, SHA_B);
      await pruneExpiredTranscripts({ ...h.env, PARLVU_TRANSCRIPT_TTL_HOURS: 'nope' }, { now: NOW });
      expect(await count(h.d1.db, 'SELECT count(*) AS total FROM caption_segment WHERE run_id = ?', invalid)).toBe(1);

      const inside = await insertRun(h.d1.db, { id: '46268:2026-12-08:fl', endedAt: NOW - 71 * HOUR, updatedAt: NOW - 71 * HOUR, segments: 1 });
      await insertSegment(h.d1.db, inside, 1, SHA_C);
      const old = await insertRun(h.d1.db, { id: '46269:2026-12-08:fl', endedAt: NOW - 73 * HOUR, updatedAt: NOW - 73 * HOUR, segments: 1 });
      await insertSegment(h.d1.db, old, 1, 'd'.repeat(64));
      // Retention point is ended_at ?? updated_at: no end falls back to the last update.
      const noEnd = await insertRun(h.d1.db, { id: '46270:2026-12-08:fl', endedAt: null, updatedAt: NOW - 73 * HOUR, segments: 1 });
      await insertSegment(h.d1.db, noEnd, 1, 'e'.repeat(64));
      await pruneExpiredTranscripts(h.env, { now: NOW });
      expect(await count(h.d1.db, 'SELECT count(*) AS total FROM caption_segment WHERE run_id = ?', inside)).toBe(1);
      expect(await count(h.d1.db, 'SELECT count(*) AS total FROM caption_segment WHERE run_id = ?', old)).toBe(0);
      expect(await count(h.d1.db, 'SELECT count(*) AS total FROM caption_segment WHERE run_id = ?', noEnd)).toBe(0);
    } finally {
      h.d1.close();
    }
  });

  it('reads a pruned run as unavailable, never as pending or an empty transcript', async () => {
    const h = harness();
    try {
      const runId = await insertRun(h.d1.db, { status: 'running', endedAt: null, updatedAt: NOW - HOUR, segments: 3 });
      const pruned = await loadParlvuCaptions({ db: h.d1.db, sessionId: '46265:2026-12-08', uiLanguage: 'en', now: NOW });
      expect(pruned.read).toMatchObject({ state: 'degraded', reason: 'empty' });

      // A run that never recorded text keeps its existing state mapping.
      await h.d1.db.prepare("UPDATE caption_run SET segments = 0 WHERE id = ?").bind(runId).run();
      const pending = await loadParlvuCaptions({ db: h.d1.db, sessionId: '46265:2026-12-08', uiLanguage: 'en', now: NOW });
      expect(pending.read.state).toBe('pending');
    } finally {
      h.d1.close();
    }
  });
});
