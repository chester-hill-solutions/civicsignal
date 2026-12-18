/**
 * Content-addressed archive primitives for the DAT-05 bulk lane.
 *
 * A retained HYDAT release is a set of immutable chunks named by their SHA-256,
 * plus a manifest that orders them. Nothing is overwritten: a put is conditional
 * on the key not existing, and a chunk that already exists is checked for size
 * rather than rewritten. This is the same package shape the proven offline slice
 * captures (services/institution-coverage/container/snapshot.py), so retained
 * bytes can be replayed by the existing Python runner as well as by this Worker.
 */
import { createHash } from 'node:crypto';
import type { ByteSource } from './sqlite';

export const CHUNK_SIZE = 16 * 1024 * 1024;

export interface ChunkRef {
  key: string;
  sha256: string;
  bytes: number;
}

/** One file captured as an ordered list of content-addressed chunks. */
export interface ChunkedFile {
  schemaVersion: 1;
  name: string;
  bytes: number;
  sha256: string;
  chunks: ChunkRef[];
}

export function hex(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = '';
  for (const byte of view) out += byte.toString(16).padStart(2, '0');
  return out;
}

export async function sha256(bytes: Uint8Array): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
}

/** Incremental SHA-256, for streams that cannot be held in memory at once. */
export function streamHash() {
  const hash = createHash('sha256');
  return {
    update(bytes: Uint8Array) { hash.update(bytes); },
    digest(): string { return hash.digest('hex'); },
  };
}

/** Writes an immutable object, tolerating an identical object already there. */
export async function putImmutable(bucket: R2Bucket, key: string, bytes: Uint8Array,
  metadata?: { contentType?: string }): Promise<'created' | 'existing'> {
  const object = await bucket.put(key, bytes, {
    onlyIf: { etagDoesNotMatch: '*' },
    ...(metadata?.contentType ? { httpMetadata: { contentType: metadata.contentType } } : {}),
  });
  if (object) return 'created';
  const existing = await bucket.head(key);
  if (!existing || existing.size !== bytes.byteLength) {
    throw new Error(`An immutable archive object already exists with different bytes: ${key}`);
  }
  return 'existing';
}

export async function readManifest(bucket: R2Bucket, key: string): Promise<ChunkedFile> {
  const object = await bucket.get(key);
  if (!object) throw new Error(`Missing archive manifest: ${key}`);
  const manifest = JSON.parse(await object.text()) as ChunkedFile;
  checkManifest(manifest);
  return manifest;
}

export function checkManifest(manifest: ChunkedFile): void {
  if (!manifest || manifest.schemaVersion !== 1 || typeof manifest.name !== 'string' ||
    !Number.isSafeInteger(manifest.bytes) || manifest.bytes < 0 || !/^[0-9a-f]{64}$/.test(manifest.sha256) ||
    !Array.isArray(manifest.chunks) || manifest.chunks.length === 0) {
    throw new Error('Invalid archive manifest.');
  }
  let total = 0;
  manifest.chunks.forEach((chunk, index) => {
    if (typeof chunk?.key !== 'string' || !/^[0-9a-f]{64}$/.test(chunk.sha256) || chunk.key !== chunkKeyFor(chunk) ||
      !Number.isSafeInteger(chunk.bytes) || chunk.bytes < 1 || chunk.bytes > CHUNK_SIZE ||
      (index < manifest.chunks.length - 1 && chunk.bytes !== CHUNK_SIZE)) {
      throw new Error('Invalid archive chunk descriptor.');
    }
    total += chunk.bytes;
  });
  if (total !== manifest.bytes) throw new Error('Archive chunk sizes do not add up to the manifest size.');
}

function chunkKeyFor(chunk: ChunkRef): string {
  // A chunk's key is prefix + '/chunks/' + sha256; the prefix is recovered from
  // the key itself so the descriptor stays self-describing.
  const suffix = `/chunks/${chunk.sha256}`;
  if (!chunk.key.endsWith(suffix)) throw new Error('Archive chunk key is not content-addressed.');
  return chunk.key;
}

/**
 * Captures a byte stream as content-addressed chunks under `prefix`.
 * Returns the manifest of the whole stream; the stream is not retained in memory.
 */
export async function captureChunks(bucket: R2Bucket, prefix: string,
  stream: ReadableStream<Uint8Array>): Promise<ChunkedFile> {
  const reader = stream.getReader();
  const hash = streamHash();
  const chunks: ChunkRef[] = [];
  let pending = new Uint8Array(CHUNK_SIZE);
  let filled = 0;
  let bytes = 0;
  const emit = async (length: number) => {
    const data = pending.slice(0, length);
    const digest = await sha256(data);
    const key = `${prefix}/chunks/${digest}`;
    await putImmutable(bucket, key, data);
    chunks.push({ key, sha256: digest, bytes: length });
    bytes += length;
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
      let offset = 0;
      while (offset < value.byteLength) {
        const count = Math.min(CHUNK_SIZE - filled, value.byteLength - offset);
        pending.set(value.subarray(offset, offset + count), filled);
        filled += count;
        offset += count;
        if (filled === CHUNK_SIZE) { await emit(CHUNK_SIZE); filled = 0; }
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (filled) await emit(filled);
  if (!chunks.length) throw new Error('Nothing was captured for an archive file.');
  return { schemaVersion: 1, name: prefix, bytes, sha256: hash.digest(), chunks };
}

/** Yields a manifest's chunks in order, checking each chunk's size and hash. */
export async function* readChunks(bucket: R2Bucket, manifest: Pick<ChunkedFile, 'chunks'>,
  options: { verify?: boolean } = {}): AsyncGenerator<Uint8Array> {
  for (const chunk of manifest.chunks) {
    const object = await bucket.get(chunk.key);
    if (!object) throw new Error(`Missing retained chunk: ${chunk.key}`);
    const bytes = new Uint8Array(await object.arrayBuffer());
    if (bytes.byteLength !== chunk.bytes) throw new Error(`Retained chunk has the wrong size: ${chunk.key}`);
    if (options.verify && await sha256(bytes) !== chunk.sha256) {
      throw new Error(`Retained chunk does not match its name: ${chunk.key}`);
    }
    yield bytes;
  }
}

/**
 * Replays a chunked file out of retained storage and returns its digest.
 * Used before pruning anything that exists only to support a restore.
 */
export async function verifyChunkedFile(bucket: R2Bucket, file: Pick<ChunkedFile, 'chunks' | 'sha256'>): Promise<string> {
  const hash = streamHash();
  for await (const chunk of readChunks(bucket, file, { verify: true })) hash.update(chunk);
  const digest = hash.digest();
  if (digest !== file.sha256) throw new Error(`The retained file does not restore to its recorded hash: ${file.sha256}`);
  return digest;
}

/** A random-access view of a chunked file. */
export function chunkedSource(bucket: R2Bucket, file: Pick<ChunkedFile, 'chunks' | 'bytes'>,
  options: { cacheChunks?: number } = {}): ByteSource {
  const offsets: number[] = [];
  let total = 0;
  for (const chunk of file.chunks) { offsets.push(total); total += chunk.bytes; }
  if (total !== file.bytes) throw new Error('Chunked file size differs from its chunks.');
  const cache = new Map<number, Uint8Array>();
  const max = options.cacheChunks ?? 2;
  const chunkAt = async (index: number) => {
    const cached = cache.get(index);
    if (cached) { cache.delete(index); cache.set(index, cached); return cached; }
    const ref = file.chunks[index];
    if (!ref) throw new Error(`Chunk index outside the file: ${index}`);
    const object = await bucket.get(ref.key);
    if (!object) throw new Error(`Missing retained chunk: ${ref.key}`);
    const bytes = new Uint8Array(await object.arrayBuffer());
    if (bytes.byteLength !== ref.bytes) throw new Error(`Retained chunk has the wrong size: ${ref.key}`);
    cache.set(index, bytes);
    if (cache.size > max) {
      const oldest = cache.keys().next();
      if (!oldest.done) cache.delete(oldest.value);
    }
    return bytes;
  };
  const locate = (offset: number) => {
    let low = 0; let high = offsets.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if ((offsets[middle] ?? Number.MAX_SAFE_INTEGER) <= offset) low = middle; else high = middle - 1;
    }
    return low;
  };
  return {
    size: total,
    async read(offset, length) {
      if (offset < 0 || length < 0 || offset + length > total) throw new Error('Read outside the chunked file bounds.');
      const out = new Uint8Array(length);
      let done = 0;
      while (done < length) {
        const position = offset + done;
        const index = locate(position);
        const chunk = await chunkAt(index);
        const within = position - (offsets[index] ?? 0);
        const count = Math.min(length - done, chunk.byteLength - within);
        out.set(chunk.subarray(within, within + count), done);
        done += count;
      }
      return out;
    },
  };
}

/** Lists immediate child prefixes under a delimiter. */
export async function listPrefixes(bucket: R2Bucket, prefix: string): Promise<string[]> {
  const prefixes: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await bucket.list({ prefix, delimiter: '/', ...(cursor ? { cursor } : {}) });
    for (const item of page.delimitedPrefixes) prefixes.push(item);
    if (page.truncated && page.cursor) cursor = page.cursor; else break;
  }
  return prefixes;
}

/** Deletes every object under a prefix. */
export async function deletePrefix(bucket: R2Bucket, prefix: string): Promise<{ objects: number; bytes: number }> {
  let objects = 0;
  let bytes = 0;
  let cursor: string | undefined;
  for (;;) {
    const page = await bucket.list({ prefix, ...(cursor ? { cursor } : {}) });
    if (page.objects.length) {
      for (const object of page.objects) bytes += object.size;
      await bucket.delete(page.objects.map(object => object.key));
      objects += page.objects.length;
    }
    if (page.truncated && page.cursor) cursor = page.cursor; else break;
  }
  return { objects, bytes };
}
