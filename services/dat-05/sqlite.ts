/**
 * A bounded, read-only SQLite b-tree reader over a random-access byte source.
 *
 * HYDAT is a plain SQLite database, and a Worker cannot load 1.2 GiB into
 * memory. This reads only the pages a scan needs through a cached source, so a
 * whole table can be walked from R2 inside a Worker's memory limit.
 *
 * Only rowid tables are read: HYDAT has no WITHOUT ROWID tables, and index
 * b-trees are never traversed. Overflow chains and all serial types are
 * handled so a row is returned exactly as SQLite stores it.
 */
import { byte, u16be, u32be } from './bytes';

export type SqliteValue = null | number | bigint | string | Uint8Array;

export interface ByteSource {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** Reads fixed-size blocks from the source and keeps the most recent ones. */
export class CachedByteSource implements ByteSource {
  readonly size: number;
  readonly blockSize: number;
  private readonly source: ByteSource;
  private readonly maxBlocks: number;
  private readonly blocks = new Map<number, Uint8Array>();

  constructor(source: ByteSource, options: { blockSize?: number; maxBlocks?: number } = {}) {
    this.source = source;
    this.size = source.size;
    this.blockSize = options.blockSize ?? 1024 * 1024;
    this.maxBlocks = options.maxBlocks ?? 24;
  }

  async read(offset: number, length: number): Promise<Uint8Array> {
    if (offset < 0 || length < 0 || offset + length > this.size) {
      throw new Error('Read outside the byte source bounds.');
    }
    const out = new Uint8Array(length);
    let done = 0;
    while (done < length) {
      const position = offset + done;
      const index = Math.floor(position / this.blockSize);
      let block = this.blocks.get(index);
      if (block) {
        // Refresh recency.
        this.blocks.delete(index);
        this.blocks.set(index, block);
      } else {
        block = await this.source.read(index * this.blockSize, Math.min(this.blockSize, this.size - index * this.blockSize));
        this.blocks.set(index, block);
        if (this.blocks.size > this.maxBlocks) {
          const oldest = this.blocks.keys().next();
          if (!oldest.done) this.blocks.delete(oldest.value);
        }
      }
      const within = position - index * this.blockSize;
      const count = Math.min(length - done, block.byteLength - within);
      out.set(block.subarray(within, within + count), done);
      done += count;
    }
    return out;
  }
}

export interface SqliteTable {
  name: string;
  rootPage: number;
  columns: string[];
}

function varint(data: Uint8Array, offset: number, end = data.length): { value: number; next: number } {
  let value = 0;
  for (let index = 0; index < 9; index++) {
    if (offset + index >= end) throw new Error('Truncated SQLite varint.');
    const current = byte(data, offset + index);
    if (index === 8) return { value: value * 256 + current, next: offset + 9 };
    value = value * 128 + (current & 0x7f);
    if ((current & 0x80) === 0) return { value, next: offset + index + 1 };
  }
  throw new Error('Unreachable SQLite varint.');
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });

/** One serial-typed value, and how many bytes it occupied. */
function decodeValue(type: number, record: Uint8Array, body: number): { value: SqliteValue; bytes: number } {
  if (type === 0) return { value: null, bytes: 0 };
  if (type >= 1 && type <= 6) return decodeInteger(type, record, body);
  if (type === 7) {
    const view = new DataView(record.buffer, record.byteOffset + body, 8);
    return { value: view.getFloat64(0, false), bytes: 8 };
  }
  if (type === 8) return { value: 0, bytes: 0 };
  if (type === 9) return { value: 1, bytes: 0 };
  if (type === 10 || type === 11) throw new Error('Reserved SQLite serial type.');
  const length = type % 2 === 0 ? (type - 12) / 2 : (type - 13) / 2;
  if (body + length > record.length) throw new Error('Truncated SQLite value.');
  const raw = record.slice(body, body + length);
  return { value: type % 2 === 0 ? raw : utf8.decode(raw), bytes: length };
}

/** Integers 1-6 are 1,2,3,4,6 or 8 big-endian bytes of two's complement. */
function decodeInteger(type: number, record: Uint8Array, body: number): { value: SqliteValue; bytes: number } {
  const width = [0, 1, 2, 3, 4, 6, 8][type] ?? 0;
  if (body + width > record.length) throw new Error('Truncated SQLite integer.');
  let value = 0n;
  for (let index = 0; index < width; index++) value = (value << 8n) | BigInt(byte(record, body + index));
  const bits = BigInt(width * 8);
  if (value >= 1n << (bits - 1n)) value -= 1n << bits;
  const safe = value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER);
  return { value: safe ? Number(value) : value, bytes: width };
}

export class SqliteReader {
  readonly pageSize: number;
  readonly usableSize: number;
  readonly pageCount: number;
  private readonly source: CachedByteSource;
  private readonly schema = new Map<string, SqliteTable>();

  private constructor(source: CachedByteSource, pageSize: number, usableSize: number, pageCount: number) {
    this.source = source;
    this.pageSize = pageSize;
    this.usableSize = usableSize;
    this.pageCount = pageCount;
  }

  static async open(source: ByteSource, options?: { blockSize?: number; maxBlocks?: number }): Promise<SqliteReader> {
    if (source.size < 512) throw new Error('The SQLite file is smaller than one page.');
    const cached = new CachedByteSource(source, options);
    const header = await cached.read(0, 100);
    if (String.fromCharCode(...header.subarray(0, 15)) !== 'SQLite format 3') {
      throw new Error('The SQLite header magic is missing.');
    }
    const declared = u16be(header, 16);
    const pageSize = declared === 1 ? 65536 : declared;
    if (pageSize < 512 || pageSize > 65536 || (pageSize & (pageSize - 1)) !== 0) {
      throw new Error(`Unsupported SQLite page size: ${pageSize}`);
    }
    if (source.size % pageSize !== 0) throw new Error('The SQLite file size is not a whole number of pages.');
    const usableSize = pageSize - byte(header, 20);
    if (usableSize < 480) throw new Error('The SQLite usable page size is too small.');
    const pageCount = u32be(header, 28);
    if (pageCount !== source.size / pageSize) {
      throw new Error(`SQLite header page count ${pageCount} differs from the file (${source.size / pageSize} pages).`);
    }
    const reader = new SqliteReader(cached, pageSize, usableSize, pageCount);
    await reader.loadSchema();
    return reader;
  }

  private async page(number: number): Promise<Uint8Array> {
    if (!Number.isInteger(number) || number < 1 || number > this.pageCount) {
      throw new Error(`SQLite page number outside the file: ${number}`);
    }
    return this.source.read((number - 1) * this.pageSize, this.pageSize);
  }

  /** Reads a record payload that may spill into overflow pages. */
  private async payload(page: Uint8Array, offset: number, size: number, local: number): Promise<Uint8Array> {
    const out = new Uint8Array(size);
    out.set(page.subarray(offset, offset + local), 0);
    let written = local;
    if (written < size) {
      let next = u32be(page, offset + local);
      const seen = new Set<number>();
      while (written < size) {
        if (next === 0 || seen.has(next)) throw new Error('Broken SQLite overflow chain.');
        seen.add(next);
        const overflow = await this.page(next);
        next = u32be(overflow, 0);
        const count = Math.min(size - written, this.usableSize - 4);
        out.set(overflow.subarray(4, 4 + count), written);
        written += count;
      }
    }
    return out;
  }

  private decodeRecord(record: Uint8Array): SqliteValue[] {
    const header = varint(record, 0);
    if (header.value > record.length) throw new Error('Truncated SQLite record header.');
    const types: number[] = [];
    let cursor = header.next;
    while (cursor < header.value) {
      const type = varint(record, cursor, header.value);
      types.push(type.value);
      cursor = type.next;
    }
    const values: SqliteValue[] = [];
    let body = header.value;
    for (const type of types) {
      const decoded = decodeValue(type, record, body);
      values.push(decoded.value);
      body += decoded.bytes;
    }
    return values;
  }

  private localPayloadSize(payload: number, leaf: boolean): number {
    const maxLocal = this.usableSize - (leaf ? 35 : 12);
    if (payload <= maxLocal) return payload;
    const minLocal = Math.floor((this.usableSize - 12) * 32 / 255) - 23;
    let local = minLocal + ((payload - minLocal) % (this.usableSize - 4));
    if (local > maxLocal) local = minLocal;
    return local;
  }

  private async loadSchema(): Promise<void> {
    for await (const { values: row } of this.tableRows(1)) {
      if (row[0] !== 'table') continue;
      const name = String(row[1]);
      const root = Number(row[3]);
      const sql = typeof row[4] === 'string' ? row[4] : '';
      if (!Number.isSafeInteger(root) || root < 1) throw new Error(`Invalid root page for ${name}.`);
      this.schema.set(name, { name, rootPage: root, columns: columnNames(sql) });
    }
    if (!this.schema.size) throw new Error('The SQLite schema is empty.');
  }

  table(name: string): SqliteTable {
    const table = this.schema.get(name);
    if (!table) throw new Error(`SQLite table is missing: ${name}`);
    return table;
  }

  tables(): SqliteTable[] {
    return [...this.schema.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Walks one rowid table in rowid order, yielding each row's rowid and decoded record. */
  async *tableRows(rootPage: number): AsyncGenerator<{ rowid: number; values: SqliteValue[] }> {
    yield* this.walk(rootPage, 0, Number.MAX_SAFE_INTEGER);
  }

  /** Yields the rows whose rowid is within [from, to], pruning subtrees outside it. */
  async *rowsBetween(rootPage: number, from: number, to: number): AsyncGenerator<{ rowid: number; values: SqliteValue[] }> {
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from > to) throw new Error('Invalid SQLite rowid range.');
    yield* this.walk(rootPage, from, to);
  }

  private async *walk(rootPage: number, from: number, to: number): AsyncGenerator<{ rowid: number; values: SqliteValue[] }> {
    const stack: { page: number; from: number; to: number }[] = [{ page: rootPage, from, to }];
    while (stack.length) {
      const current = stack.pop();
      if (!current) return;
      const { page: number, from: low, to: high } = current;
      const page = await this.page(number);
      const header = number === 1 ? 100 : 0;
      const type = byte(page, header);
      const cells = u16be(page, header + 3);
      if (type === 13) {
        const pointers = header + 8;
        for (let index = 0; index < cells; index++) {
          const cell = u16be(page, pointers + index * 2);
          const payload = varint(page, cell);
          const rowid = varint(page, payload.next);
          if (rowid.value < low) continue;
          if (rowid.value > high) return;
          const local = this.localPayloadSize(payload.value, true);
          yield { rowid: rowid.value, values: this.decodeRecord(await this.payload(page, rowid.next, payload.value, local)) };
        }
      } else if (type === 5) {
        const pointers = header + 12;
        const children: { page: number; from: number; to: number }[] = [];
        let previous = -1;
        for (let index = 0; index < cells; index++) {
          const cell = u16be(page, pointers + index * 2);
          // Interior cells are (child page, largest rowid in that child).
          const child = u32be(page, cell);
          const key = varint(page, cell + 4).value;
          children.push({ page: child, from: Math.max(low, previous + 1), to: Math.min(high, key) });
          previous = key;
        }
        children.push({ page: u32be(page, header + 8), from: Math.max(low, previous + 1), to: high });
        // Push in reverse so the left-most child is visited first.
        for (let index = children.length - 1; index >= 0; index--) {
          const child = children[index];
          if (child && child.from <= child.to) stack.push(child);
        }
      } else if (type === 10 || type === 2) {
        throw new Error('The SQLite table points at an index b-tree.');
      } else {
        throw new Error(`Unknown SQLite b-tree page type: ${type}`);
      }
    }
  }
}

/** Column names from a CREATE TABLE statement, in declaration order. */
export function columnNames(sql: string): string[] {
  const open = sql.indexOf('(');
  const close = sql.lastIndexOf(')');
  if (open < 0 || close <= open) return [];
  const body = sql.slice(open + 1, close);
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let index = 0; index < body.length; index++) {
    const char = body[index];
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'" || char === '`' || char === '[') {
      quote = char === '[' ? ']' : char;
    } else if (char === '(') depth++;
    else if (char === ')') depth--;
    else if (char === ',' && depth === 0) { parts.push(body.slice(start, index)); start = index + 1; }
  }
  parts.push(body.slice(start));
  return parts.map(part => part.trim()).filter(part => part && !/^(?:CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN)\b/i.test(part))
    .map(part => part.match(/^(?:"([^"]+)"|'([^']+)'|`([^`]+)`|\[([^\]]+)\]|([A-Za-z_][A-Za-z0-9_$]*))/))
    .filter((match): match is RegExpMatchArray => Boolean(match))
    .map(match => match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? '');
}
