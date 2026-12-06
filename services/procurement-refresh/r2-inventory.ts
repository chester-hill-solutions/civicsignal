/**
 * Publications R2 consumption for the procurement refresh lane.
 * Layout (verified 2026-12-06 against civicsignal-stage-weekly):
 *   weekly/publication-canadabuys-tender-notices/runs/<instance>.json
 *     -> state {key, sha256} manifest
 *     -> manifest.chunks[] (sha256-keyed objects)
 *     -> gzip tar containing archive/latest.json (inventory records,
 *        already in consolidated tender-row shape)
 * This module is the tested reader; worker wiring lands after the
 * first cron receipt proves the direct-fetch v1 lane.
 */
import { Sha256 } from './sha256';

export interface InventoryRecord {
  referenceNumber?: string | null;
  amendmentNumber?: string | null;
  solicitationNumber?: string | null;
  titleEn?: string | null;
  titleFr?: string | null;
  publishedAt?: string | null;
  closingAt?: string | null;
  amendedAt?: string | null;
  statusEn?: string | null;
  statusFr?: string | null;
  issuingOrganizationEn?: string | null;
  issuingOrganizationFr?: string | null;
  noticeTypeEn?: string | null;
  noticeTypeFr?: string | null;
  noticeUrlEn?: string | null;
  noticeUrlFr?: string | null;
  sourceUrl?: string | null;
  [key: string]: unknown;
}

export interface LatestInventory {
  records: InventoryRecord[];
  inventorySha256: string;
  inventoryBytes: number;
  receiptKey: string;
  manifestKey: string;
  chunkSha256: string;
}

const RUNS_PREFIX = 'weekly/publication-canadabuys-tender-notices/runs/';
const ENTRY_NAME = 'archive/latest.json';
const MAX_ENTRY_BYTES = 64 * 1024 * 1024;

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) { chunks.push(value); total += value.length; }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
  return out;
}

interface TarEntry { name: string; size: number; body: Uint8Array }

interface ByteReader {
  read: () => Promise<{ done: boolean; value?: Uint8Array }>;
}

class TarReader {
  private buffer: Uint8Array = new Uint8Array(0);
  private reader: ByteReader;
  private eof = false;

  constructor(stream: ReadableStream<Uint8Array>) {
    this.reader = stream.getReader() as unknown as ByteReader;
  }

  private async fill(min: number): Promise<boolean> {
    while (this.buffer.length < min && !this.eof) {
      const { done, value } = await this.reader.read();
      if (done) { this.eof = true; break; }
      if (value) {
        const merged = new Uint8Array(this.buffer.length + value.length);
        merged.set(this.buffer);
        merged.set(value, this.buffer.length);
        this.buffer = merged;
      }
    }
    return this.buffer.length >= min;
  }

  private take(n: number): Uint8Array {
    const out = this.buffer.subarray(0, n);
    this.buffer = this.buffer.subarray(n);
    return out;
  }

  async nextEntry(): Promise<TarEntry | null> {
    if (!(await this.fill(512))) return null;
    const header = this.take(512);
    if (header.every(b => b === 0)) return null;
    const decode = (start: number, len: number) => new TextDecoder().decode(header.subarray(start, start + len)).replace(/\0.*$/s, '');
    const size = parseInt(decode(124, 12).trim() || '0', 8);
    let name = decode(0, 100);
    const prefix = decode(345, 155);
    if (prefix) name = prefix + '/' + name;
    const body = size > 0 ? await this.readBody(size) : new Uint8Array(0);
    return { name, size, body };
  }

  private async readBody(size: number): Promise<Uint8Array> {
    const parts: Uint8Array[] = [];
    let remaining = size;
    while (remaining > 0) {
      if (!(await this.fill(Math.min(remaining, 65536)))) break;
      const take = this.take(Math.min(remaining, this.buffer.length));
      parts.push(new Uint8Array(take));
      remaining -= take.length;
    }
    const pad = (512 - (size % 512)) % 512;
    if (pad > 0) { await this.fill(pad); this.take(pad); }
    const out = new Uint8Array(size - remaining);
    let offset = 0;
    for (const part of parts) { out.set(part, offset); offset += part.length; }
    return out;
  }
}

interface ManifestShape { chunks?: Array<{ key: string; sha256: string; bytes: number }> }
interface ReceiptShape { state?: { key: string; sha256: string } }

export async function readLatestInventory(bucket: R2Bucket): Promise<LatestInventory> {
  const listed = await bucket.list({ prefix: RUNS_PREFIX });
  const keys = listed.objects.map(obj => obj.key).sort();
  const receiptKey = keys.at(-1);
  if (!receiptKey) throw new Error('No publications runs in R2 prefix ' + RUNS_PREFIX);
  const receiptObj = await bucket.get(receiptKey);
  if (!receiptObj) throw new Error('Missing receipt object ' + receiptKey);
  const receipt = JSON.parse(await receiptObj.text()) as ReceiptShape;
  const manifestKey = receipt.state?.key;
  if (!manifestKey) throw new Error('Receipt has no state manifest: ' + receiptKey);
  const manifestObj = await bucket.get(manifestKey);
  if (!manifestObj) throw new Error('Missing manifest object ' + manifestKey);
  const manifest = JSON.parse(await manifestObj.text()) as ManifestShape;
  const chunk = manifest.chunks?.[0];
  if (!chunk) throw new Error('Manifest has no chunks: ' + manifestKey);

  const chunkObj = await bucket.get(chunk.key);
  if (!chunkObj?.body) throw new Error('Missing chunk object ' + chunk.key);
  const [hashBranch, tarBranch] = chunkObj.body.tee();
  const sha = new Sha256();
  const hashDone = (async () => {
    const reader = hashBranch.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) sha.update(value);
    }
    return sha.digestHex();
  })();
  const tar = new TarReader(tarBranch.pipeThrough(new DecompressionStream('gzip')));
  let inventory: LatestInventory | null = null;
  for (;;) {
    const entry = await tar.nextEntry();
    if (!entry) break;
    if (entry.name !== ENTRY_NAME) continue;
    if (entry.body.length > MAX_ENTRY_BYTES) throw new Error('Inventory entry exceeds size cap');
    const parsed = JSON.parse(new TextDecoder().decode(entry.body)) as { records?: InventoryRecord[] };
    if (!Array.isArray(parsed.records)) throw new Error('Inventory has no records array');
    const entrySha = new Sha256();
    entrySha.update(entry.body);
    inventory = {
      records: parsed.records,
      inventorySha256: entrySha.digestHex(),
      inventoryBytes: entry.body.length,
      receiptKey,
      manifestKey,
      chunkSha256: chunk.sha256,
    };
    break;
  }
  const actualChunkSha = await hashDone;
  if (actualChunkSha !== chunk.sha256) throw new Error('Chunk SHA-256 mismatch for ' + chunk.key);
  if (!inventory) throw new Error('Inventory entry ' + ENTRY_NAME + ' not found in chunk ' + chunk.key);
  return inventory;
}