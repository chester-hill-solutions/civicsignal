#!/usr/bin/env bun
import { createReadStream, existsSync, mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Database } from 'bun:sqlite';
import { fetchWithAuth } from './lib/cloudflare-auth';

const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID ?? 'ad5ec479b9a421faa2ed06c3d1c2b23a';
const INDEX = process.env.RELATED_VECTORIZE_INDEX ?? 'civicsignal-preview-related-gemma';
const MODEL = '@cf/google/embeddinggemma-2';
const DIMENSIONS = 768;
const PRICE_PER_MILLION = 0.0017;
const ROOT = process.env.RELATED_CORPUS_DIR ?? 'dist/related';
const CHECKPOINT = process.env.RELATED_CHECKPOINT ?? ROOT + '/checkpoint-gemma.sqlite';

type Chunk = { id: string; recordKey: string; chunkIndex: number; source: string; kind: string;
  language: 'en' | 'fr'; date?: string | null; title: string; citationUrl?: string | null; excerpt: string; text: string };

function parseArgs() {
  const out = { stage: 'all' as 'all' | 'committee' | 'hansard', limit: Infinity, concurrency: 4, tokenBudget: 80000, dryRun: false };
  for (let i = 2; i < process.argv.length; i++) {
    const key = process.argv[i]; const value = process.argv[i + 1];
    if (key === '--stage') { out.stage = value as typeof out.stage; i++; }
    else if (key === '--limit') { out.limit = Number(value); i++; }
    else if (key === '--concurrency') { out.concurrency = Number(value); i++; }
    else if (key === '--token-budget') { out.tokenBudget = Number(value); i++; }
    else if (key === '--dry-run') out.dryRun = true;
    else throw new Error('Usage: --stage <all|committee|hansard> [--limit N] [--concurrency 1..8] [--dry-run]');
  }
  if (!['all', 'committee', 'hansard'].includes(out.stage) || out.concurrency < 1 || out.concurrency > 8) throw new Error('Invalid --stage or --concurrency.');
  return out;
}
const options = parseArgs();
mkdirSync(ROOT, { recursive: true });
const checkpoint = new Database(CHECKPOINT);
checkpoint.exec(`CREATE TABLE IF NOT EXISTS done (id TEXT PRIMARY KEY, record_key TEXT NOT NULL, chunk_index INTEGER NOT NULL, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY AUTOINCREMENT, stage TEXT NOT NULL, started_at INTEGER NOT NULL,
    finished_at INTEGER, uploaded INTEGER NOT NULL DEFAULT 0, tokens INTEGER NOT NULL DEFAULT 0, note TEXT);`);
const done = new Set<string>();
for (const row of checkpoint.query('SELECT id FROM done').all() as { id: string }[]) done.add(row.id);
const run = checkpoint.query('INSERT INTO runs(stage, started_at) VALUES (?, ?) RETURNING id').get(options.stage, Date.now()) as { id: number };
const markDone = checkpoint.query('INSERT OR IGNORE INTO done(id, record_key, chunk_index, at) VALUES (?, ?, ?, ?)');
const started = Date.now();
let read = 0, embedded = 0, skipped = 0, uploaded = 0, tokens = 0, batches = 0, failed = 0, stopping = false;
const total = options.stage === 'committee' ? 0 : options.stage === 'hansard' ? 0 : 0;
// Measured on 100 real chunks: 350,000 characters used 69,552 input tokens.
function estimateTokens(text: string) { return Math.ceil(text.length / 5.0); }
function log(event: Record<string, unknown>) { console.log(JSON.stringify({ at: new Date().toISOString(), elapsedSeconds: Math.round((Date.now() - started) / 1000), ...event })); }
function metadata(chunk: Chunk) {
  const value: Record<string, string | number> = { recordKey: chunk.recordKey, chunkIndex: chunk.chunkIndex,
    source: chunk.source, kind: chunk.kind, language: chunk.language, title: chunk.title.slice(0, 300), excerpt: chunk.excerpt.slice(0, 400) };
  if (chunk.date) value.date = chunk.date;
  if (chunk.citationUrl) value.citationUrl = chunk.citationUrl.slice(0, 1500);
  return value;
}
async function embed(batch: Chunk[]): Promise<number[][]> {
  // The instruction prefixes are the model's own contract: the corpus is
  // embedded as documents, and the query path uses the query template. Doing
  // this here rather than at the caller keeps the two spaces consistent.
  const input = batch.map(chunk => `title: ${chunk.title.slice(0, 300)} | text: ${chunk.text.slice(0, 6000)}`);
  const response = await fetchWithAuth(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai/run/${MODEL}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ input }) });
  if (!response.ok) throw new Error(`encoder ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const body = await response.json() as { result?: { data?: { embedding?: number[] }[]; usage?: { prompt_tokens?: number } } };
  const vectors = (body.result?.data ?? []).map(entry => entry.embedding ?? []);
  if (vectors.length !== batch.length || vectors.some(vector => vector.length !== DIMENSIONS)) {
    throw new Error(`encoder returned ${vectors.length} of ${batch.length} vectors`);
  }
  tokens += body.result?.usage?.prompt_tokens ?? 0;
  return vectors;
}
async function upsert(batch: Chunk[], vectors: number[][]) {
  const lines = batch.map((chunk, at) => JSON.stringify({ id: chunk.id, values: vectors[at], metadata: metadata(chunk) })).join('\n') + '\n';
  const response = await fetchWithAuth(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/vectorize/v2/indexes/${INDEX}/upsert`, {
    method: 'POST', headers: { 'content-type': 'application/x-ndjson' }, body: lines });
  if (!response.ok) throw new Error(`index ${response.status}: ${(await response.text()).slice(0, 300)}`);
  checkpoint.transaction(() => { for (const chunk of batch) markDone.run(chunk.id, chunk.recordKey, chunk.chunkIndex, Date.now()); })();
  uploaded += batch.length;
}
async function handle(batch: Chunk[]) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const vectors = await embed(batch);
      await upsert(batch, vectors);
      embedded += batch.length; batches++; failed = 0;
      if (embedded % 1000 < batch.length) log({ event: 'progress', embedded, uploaded, skipped, tokens, batches,
        costUsd: Number((tokens * PRICE_PER_MILLION / 1e6).toFixed(4)), chunksPerSecond: Number((embedded / ((Date.now() - started) / 1000)).toFixed(1)) });
      return;
    } catch (error) {
      failed++;
      log({ event: 'batch-error', attempt: attempt + 1, message: String(error).slice(0, 300), consecutiveFailures: failed });
      if (failed >= 12) { stopping = true; log({ event: 'stopping', reason: 'too many consecutive failures' }); throw error; }
      await new Promise(resolve => setTimeout(resolve, Math.min(30000, 500 * 2 ** attempt)));
    }
  }
}
async function* stageChunks(stage: 'committee' | 'hansard') {
  const path = ROOT + '/' + stage + '-chunks.jsonl';
  if (!existsSync(path)) throw new Error('missing ' + path);
  const reader = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  let yielded = 0;
  for await (const line of reader) {
    if (!line.trim()) continue;
    const chunk = JSON.parse(line) as Chunk;
    read++;
    if (done.has(chunk.id)) { skipped++; continue; }
    yielded++;
    yield chunk;
    if (yielded >= options.limit) return;
  }
}

function sleep(ms: number) { return new Promise(resolve => setTimeout(resolve, ms)); }

async function runStage(stage: 'committee' | 'hansard') {
  log({ event: 'stage-start', stage });
  if (options.dryRun) {
    let count = 0;
    let estimated = 0;
    for await (const chunk of stageChunks(stage)) { count++; estimated += estimateTokens(chunk.text); }
    log({ event: 'dry-run', stage, remaining: count, read, skipped, estimatedTokens: estimated });
    return;
  }
  const queue: Chunk[][] = [];
  const maxQueued = options.concurrency * 3;
  let producerDone = false;
  let produced = 0;
  let producerError: unknown;
  const producer = (async () => {
    let batch: Chunk[] = [];
    let budget = 0;
    for await (const chunk of stageChunks(stage)) {
      const cost = estimateTokens(chunk.text);
      if (batch.length && (budget + cost > options.tokenBudget || batch.length >= 100)) {
        while (queue.length >= maxQueued) await sleep(50);
        queue.push(batch); produced += batch.length; batch = []; budget = 0;
      }
      batch.push(chunk); budget += cost;
    }
    if (batch.length) { while (queue.length >= maxQueued) await sleep(50); queue.push(batch); produced += batch.length; }
    producerDone = true;
  })().catch(error => { producerError = error; producerDone = true; });
  async function worker() {
    while (!stopping && (!producerDone || queue.length)) {
      const batch = queue.shift();
      if (!batch) { await sleep(50); continue; }
      await handle(batch);
    }
  }
  await Promise.all(Array.from({ length: options.concurrency }, worker));
  await producer;
  if (producerError) throw producerError;
  log({ event: 'stage-done', stage, embedded, uploaded, skipped, tokens });
}
try {
  if (options.stage === 'all' || options.stage === 'committee') await runStage('committee');
  if (!stopping && (options.stage === 'all' || options.stage === 'hansard')) await runStage('hansard');
  checkpoint.query('UPDATE runs SET finished_at=?, uploaded=?, tokens=?, note=? WHERE id=?')
    .run(Date.now(), uploaded, tokens, stopping ? 'stopped' : 'complete', run.id);
  log({ event: 'finished', embedded, uploaded, skipped, tokens, costUsd: Number((tokens * PRICE_PER_MILLION / 1e6).toFixed(4)), stopping });
} catch (error) {
  checkpoint.query('UPDATE runs SET finished_at=?, uploaded=?, tokens=?, note=? WHERE id=?')
    .run(Date.now(), uploaded, tokens, 'failed: ' + String(error).slice(0, 300), run.id);
  log({ event: 'failed', message: String(error).slice(0, 500), embedded, uploaded, skipped, tokens });
  process.exitCode = 1;
}
