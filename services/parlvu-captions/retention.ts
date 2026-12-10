/**
 * Transcript-text retention for the ParlVu caption store.
 *
 * Publisher audio bytes stay under the storage contract (docs/parlvu/08
 * section 3); what expires is the machine transcript: caption_segment rows, the
 * run's VTT and the content-addressed ASR JSON that no surviving segment still
 * references. caption_run (metadata and coverage), manifests, audio objects and
 * every row in another database (clip excerpts, clip metadata, citations) are
 * kept.
 *
 * Retention point: `ended_at ?? updated_at` - 72 h after the sitting ended, or
 * 72 h after the last update for a run that never recorded an end. The prune is
 * idempotent and bounded: at most PRUNE_RUN_BATCH expired runs and one
 * PRUNE_SEGMENT_BATCH of segments per run per invocation. A later invocation
 * continues where this one stopped.
 */
import { transcriptKey } from './capture';

/** Hours of transcript text kept after a run's retention point. */
export const TRANSCRIPT_TTL_HOURS = 72;
/** Env override, read once per invocation (never inside a query). */
export const TRANSCRIPT_TTL_ENV = 'PARLVU_TRANSCRIPT_TTL_HOURS';
/** caption_segment rows removed per expired run per invocation. */
export const PRUNE_SEGMENT_BATCH = 500;
/** Expired runs examined per invocation. */
export const PRUNE_RUN_BATCH = 5;
/** Keeps bound parameters under D1's per-statement limit. */
const ASR_CHUNK = 90;

export interface RetentionEnv {
  CAPTIONS_DB: D1Database;
  CAPTIONS: R2Bucket;
  PARLVU_TRANSCRIPT_TTL_HOURS?: string;
}

export function ttlHours(env: Pick<RetentionEnv, 'PARLVU_TRANSCRIPT_TTL_HOURS'>): number {
  const raw = env.PARLVU_TRANSCRIPT_TTL_HOURS?.trim();
  if (!raw) return TRANSCRIPT_TTL_HOURS;
  const hours = Number(raw);
  return Number.isFinite(hours) && hours > 0 ? hours : TRANSCRIPT_TTL_HOURS;
}

export function ttlMs(env: Pick<RetentionEnv, 'PARLVU_TRANSCRIPT_TTL_HOURS'>): number {
  return ttlHours(env) * 3_600_000;
}

export interface PruneSummary {
  runs: number;
  segments: number;
  asrObjects: number;
  claims: number;
  vttObjects: number;
  errors: number;
}

interface ExpiredRun {
  id: string;
  vtt_key: string | null;
}

interface SegmentRef {
  id: string;
  audio_sha256: string;
  model: string;
}

interface AsrPair {
  sha: string;
  model: string;
}

function pairKey(sha: string, model: string): string {
  return `${sha}\u0000${model}`;
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
}

function placeholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ');
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'failed';
}

/**
 * Deletes one bounded batch of transcript text from every expired run it can
 * see. Never throws: a failure is counted and logged with a run id and counts
 * only, so the cron keeps its other work.
 */
export async function pruneExpiredTranscripts(
  env: RetentionEnv,
  options: { now?: number } = {},
): Promise<PruneSummary> {
  const summary: PruneSummary = { runs: 0, segments: 0, asrObjects: 0, claims: 0, vttObjects: 0, errors: 0 };
  // A partially bound environment (a unit test, a preview without the caption
  // store) is a no-op, not a cron-path failure.
  if (!env.CAPTIONS_DB || !env.CAPTIONS) return summary;
  const now = options.now ?? Date.now();
  const cutoff = now - ttlMs(env);
  let expired: ExpiredRun[];
  try {
    const rows = await env.CAPTIONS_DB.prepare(
      `SELECT id, vtt_key FROM caption_run
        WHERE COALESCE(ended_at, updated_at) < ?
          AND (vtt_key IS NOT NULL
            OR EXISTS (SELECT 1 FROM caption_segment WHERE run_id = caption_run.id))
        ORDER BY COALESCE(ended_at, updated_at)
        LIMIT ?`,
    ).bind(cutoff, PRUNE_RUN_BATCH).all<ExpiredRun>();
    expired = rows.results;
  } catch (error) {
    summary.errors++;
    console.error(JSON.stringify({ at: 'parlvu-captions/retention', error: errorMessage(error) }));
    return summary;
  }

  for (const run of expired) {
    summary.runs++;
    try {
      const pruned = await pruneRun(env, run);
      summary.segments += pruned.segments;
      summary.asrObjects += pruned.asrObjects;
      summary.claims += pruned.claims;
      summary.vttObjects += pruned.vttObjects;
    } catch (error) {
      summary.errors++;
      console.error(JSON.stringify({ at: 'parlvu-captions/retention', run: run.id, error: errorMessage(error) }));
    }
  }

  const changed = summary.runs + summary.segments + summary.asrObjects + summary.claims + summary.vttObjects;
  if (changed > 0 || summary.errors > 0) {
    console.log(JSON.stringify({ at: 'parlvu-captions/retention', cutoff, ...summary }));
  }
  return summary;
}

async function pruneRun(
  env: RetentionEnv,
  run: ExpiredRun,
): Promise<Omit<PruneSummary, 'runs' | 'errors'>> {
  const result = { segments: 0, asrObjects: 0, claims: 0, vttObjects: 0 };
  const batch = await env.CAPTIONS_DB.prepare(
    'SELECT id, audio_sha256, model FROM caption_segment WHERE run_id = ? ORDER BY sequence LIMIT ?',
  ).bind(run.id, PRUNE_SEGMENT_BATCH).all<SegmentRef>();
  if (batch.results.length > 0) {
    await env.CAPTIONS_DB.prepare(
      `DELETE FROM caption_segment WHERE id IN (
         SELECT id FROM caption_segment WHERE run_id = ? ORDER BY sequence LIMIT ?)`,
    ).bind(run.id, PRUNE_SEGMENT_BATCH).run();
    result.segments = batch.results.length;
    const pairs = new Map<string, AsrPair>();
    for (const row of batch.results) {
      pairs.set(pairKey(row.audio_sha256, row.model), { sha: row.audio_sha256, model: row.model });
    }
    const asr = await pruneAsr(env, [...pairs.values()]);
    result.asrObjects = asr.objects;
    result.claims = asr.claims;
  }

  const remaining = await env.CAPTIONS_DB.prepare(
    'SELECT 1 AS present FROM caption_segment WHERE run_id = ? LIMIT 1',
  ).bind(run.id).first<{ present: number }>();
  if (!remaining) {
    if (run.vtt_key) {
      await env.CAPTIONS.delete(run.vtt_key);
      result.vttObjects = 1;
    }
    await env.CAPTIONS_DB.prepare(
      'UPDATE caption_run SET vtt_key = NULL WHERE id = ? AND vtt_key IS NOT NULL',
    ).bind(run.id).run();
  }
  return result;
}

/**
 * Drops the ASR JSON and claim for every content-addressed pair that no
 * surviving caption_segment references. A pair shared with another run (or
 * with a later sequence of this run) is kept. Claims go before text, so a claim
 * can never point at a deleted transcript.
 */
async function pruneAsr(env: RetentionEnv, pairs: AsrPair[]): Promise<{ objects: number; claims: number }> {
  if (pairs.length === 0) return { objects: 0, claims: 0 };
  const survivors = new Set<string>();
  const shas = [...new Set(pairs.map((pair) => pair.sha))];
  for (const chunk of chunks(shas, ASR_CHUNK)) {
    const rows = await env.CAPTIONS_DB.prepare(
      `SELECT DISTINCT audio_sha256, model FROM caption_segment
        WHERE audio_sha256 IN (${placeholders(chunk.length)})`,
    ).bind(...chunk).all<{ audio_sha256: string; model: string }>();
    for (const row of rows.results) survivors.add(pairKey(row.audio_sha256, row.model));
  }

  const dead = pairs.filter((pair) => !survivors.has(pairKey(pair.sha, pair.model)));
  if (dead.length === 0) return { objects: 0, claims: 0 };

  const byModel = new Map<string, string[]>();
  for (const pair of dead) {
    const modelShas = byModel.get(pair.model) ?? [];
    modelShas.push(pair.sha);
    byModel.set(pair.model, modelShas);
  }
  let claims = 0;
  for (const [model, modelShas] of byModel) {
    for (const chunk of chunks(modelShas, ASR_CHUNK)) {
      const deleted = await env.CAPTIONS_DB.prepare(
        `DELETE FROM caption_asr_claim WHERE model = ? AND audio_sha256 IN (${placeholders(chunk.length)})`,
      ).bind(model, ...chunk).run();
      claims += deleted.meta?.changes ?? 0;
    }
  }

  await env.CAPTIONS.delete(dead.map((pair) => transcriptKey(pair.model, pair.sha)));
  return { objects: dead.length, claims };
}
